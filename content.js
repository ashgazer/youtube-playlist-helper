const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const SCRAPE_TICK_MS = 400;
const SCRAPE_MAX_TICKS = 200;
const SCRAPE_STABLE_TICKS = 4;
const WATCH_THRESHOLD_MS = 15000;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getPlaylistIdFromUrl() {
  return new URL(location.href).searchParams.get('list');
}

function getVideoIdFromUrl() {
  return new URL(location.href).searchParams.get('v');
}

function isPlaylistPage() {
  return location.pathname === '/playlist';
}

function isWatchPage() {
  return location.pathname === '/watch';
}

async function waitForFirstItem(selector, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (document.querySelector(selector)) return true;
    await sleep(200);
  }
  return false;
}

function getScrollContainer() {
  if (isPlaylistPage()) return null;
  return (
    document.querySelector('ytd-playlist-panel-renderer #items') ||
    document.querySelector('ytd-playlist-panel-renderer #playlist-items') ||
    null
  );
}

async function autoScrollUntilStable(itemSelector) {
  let lastCount = -1;
  let stableTicks = 0;
  let ticks = 0;
  const sidebar = getScrollContainer();

  while (stableTicks < SCRAPE_STABLE_TICKS && ticks < SCRAPE_MAX_TICKS) {
    const items = document.querySelectorAll(itemSelector);
    if (items.length === lastCount) {
      stableTicks++;
    } else {
      stableTicks = 0;
      lastCount = items.length;
    }

    if (sidebar) {
      sidebar.scrollTop = sidebar.scrollHeight;
    } else if (items.length > 0) {
      items[items.length - 1].scrollIntoView({ block: 'end' });
    } else if (isPlaylistPage()) {
      window.scrollTo(0, document.documentElement.scrollHeight);
    }

    await sleep(SCRAPE_TICK_MS);
    ticks++;
  }

  return lastCount;
}

function parseDurationText(text) {
  if (!text) return null;
  const cleaned = text.trim();
  if (!/^[\d:]+$/.test(cleaned)) return null;
  const parts = cleaned.split(':').map((p) => parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  let seconds = 0;
  for (const p of parts) seconds = seconds * 60 + p;
  return seconds;
}

function extractDurationSeconds(el) {
  const durEl =
    el.querySelector('ytd-thumbnail-overlay-time-status-renderer #text') ||
    el.querySelector('ytd-thumbnail-overlay-time-status-renderer span') ||
    el.querySelector('#text.ytd-thumbnail-overlay-time-status-renderer');
  return parseDurationText(durEl?.textContent || '');
}

function extractItem(el, fallbackIndex) {
  const titleEl = el.querySelector('#video-title');
  const linkEl =
    el.querySelector('a#wc-endpoint') ||
    el.querySelector('a#video-title') ||
    el.querySelector('a[href*="watch?v="]');

  const title = (titleEl?.getAttribute('title') || titleEl?.textContent || '').trim();
  const href = linkEl?.getAttribute('href') || '';
  const videoIdMatch = href.match(/[?&]v=([^&#]+)/);
  if (!videoIdMatch || !title) return null;

  const indexMatch = href.match(/[?&]index=(\d+)/);
  const index = indexMatch ? parseInt(indexMatch[1], 10) : fallbackIndex;

  const se = parseSE(title);
  const epOnly = se ? null : parseEpisodeOnly(title);
  return {
    videoId: videoIdMatch[1],
    title,
    index,
    durationSeconds: extractDurationSeconds(el),
    season: se?.season ?? null,
    episode: se?.episode ?? null,
    confidence: se?.confidence ?? (epOnly ? 'low' : null),
    episodeGuess: epOnly?.episode ?? null
  };
}

function getPlaylistTitle() {
  const candidates = [
    'ytd-playlist-header-renderer yt-formatted-string.title',
    'ytd-playlist-header-renderer h1',
    'ytd-playlist-panel-renderer #playlist-title',
    'ytd-playlist-panel-renderer .title'
  ];
  for (const sel of candidates) {
    const el = document.querySelector(sel);
    const text = el?.textContent?.trim();
    if (text) return text;
  }
  return null;
}

async function scrapePlaylist() {
  const itemSelector = isPlaylistPage()
    ? 'ytd-playlist-video-renderer'
    : 'ytd-playlist-panel-video-renderer';

  const found = await waitForFirstItem(itemSelector);
  if (!found) return { items: [], title: null };

  await autoScrollUntilStable(itemSelector);

  const seen = new Set();
  const items = [];
  document.querySelectorAll(itemSelector).forEach((el, i) => {
    const item = extractItem(el, i + 1);
    if (!item) return;
    if (seen.has(item.videoId)) return;
    seen.add(item.videoId);
    items.push(item);
  });

  items.sort((a, b) => a.index - b.index);
  return { items: inferSeasonsFromList(items), title: getPlaylistTitle() };
}

async function getCached(playlistId) {
  const key = `pl:${playlistId}`;
  const result = await chrome.storage.local.get(key);
  return result[key] || null;
}

async function setCached(playlistId, items, title) {
  const key = `pl:${playlistId}`;
  await chrome.storage.local.set({
    [key]: { items, title, scrapedAt: Date.now() }
  });
}

async function getWatched(playlistId) {
  const key = `watched:${playlistId}`;
  const result = await chrome.storage.local.get(key);
  return result[key] || { ids: [], lastWatched: null, updatedAt: 0 };
}

async function setWatched(playlistId, data) {
  const key = `watched:${playlistId}`;
  await chrome.storage.local.set({ [key]: data });
}

async function markWatched(playlistId, videoId, watched) {
  const data = await getWatched(playlistId);
  const set = new Set(data.ids);
  if (watched) set.add(videoId);
  else set.delete(videoId);
  const next = {
    ids: [...set],
    lastWatched: watched ? videoId : data.lastWatched,
    updatedAt: Date.now()
  };
  await setWatched(playlistId, next);
  return next;
}

let watchTimer = null;
let trackedKey = null;

function clearWatchTimer() {
  if (watchTimer) {
    clearTimeout(watchTimer);
    watchTimer = null;
  }
}

function scheduleWatchTracking() {
  clearWatchTimer();
  if (!isWatchPage()) return;
  const videoId = getVideoIdFromUrl();
  const playlistId = getPlaylistIdFromUrl();
  if (!videoId || !playlistId) return;
  const key = `${playlistId}:${videoId}`;
  if (trackedKey === key) return;
  watchTimer = setTimeout(async () => {
    trackedKey = key;
    await markWatched(playlistId, videoId, true);
  }, WATCH_THRESHOLD_MS);
}

let lastUrl = location.href;
setInterval(() => {
  if (location.href !== lastUrl) {
    lastUrl = location.href;
    scheduleWatchTracking();
  }
}, 1000);
scheduleWatchTracking();

async function handleGetPlaylistInfo({ forceRefresh = false } = {}) {
  const playlistId = getPlaylistIdFromUrl();
  if (!playlistId) return { error: 'no_playlist' };

  const watched = await getWatched(playlistId);
  const currentVideoId = getVideoIdFromUrl();

  if (!forceRefresh) {
    const cached = await getCached(playlistId);
    if (cached && Date.now() - cached.scrapedAt < CACHE_TTL_MS) {
      return {
        playlistId,
        items: cached.items,
        title: cached.title || null,
        cached: true,
        scrapedAt: cached.scrapedAt,
        watched,
        currentVideoId
      };
    }
  }

  const { items, title } = await scrapePlaylist();
  if (items.length > 0) {
    await setCached(playlistId, items, title);
  }
  return {
    playlistId,
    items,
    title,
    cached: false,
    scrapedAt: Date.now(),
    watched,
    currentVideoId
  };
}

function jumpTo({ videoId, playlistId, index, newTab = false }) {
  const url = new URL('https://www.youtube.com/watch');
  url.searchParams.set('v', videoId);
  url.searchParams.set('list', playlistId);
  if (Number.isFinite(index)) {
    url.searchParams.set('index', String(index));
  }
  if (newTab) {
    window.open(url.toString(), '_blank', 'noopener');
  } else {
    location.href = url.toString();
  }
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === 'getPlaylistInfo') {
    handleGetPlaylistInfo({ forceRefresh: !!msg.forceRefresh }).then(sendResponse);
    return true;
  }
  if (msg?.type === 'jumpTo') {
    jumpTo(msg);
    sendResponse({ ok: true });
    return false;
  }
  if (msg?.type === 'setWatched') {
    markWatched(msg.playlistId, msg.videoId, !!msg.watched).then((watched) =>
      sendResponse({ ok: true, watched })
    );
    return true;
  }
  if (msg?.type === 'ping') {
    sendResponse({ ok: true, hasPlaylist: !!getPlaylistIdFromUrl() });
    return false;
  }
  return false;
});

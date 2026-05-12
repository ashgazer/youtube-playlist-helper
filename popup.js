const jumpEl = document.getElementById('jump');
const searchEl = document.getElementById('search');
const listEl = document.getElementById('list');
const statusEl = document.getElementById('status');
const countEl = document.getElementById('count');
const runtimeEl = document.getElementById('runtime');
const refreshBtn = document.getElementById('refresh');
const resumeBtn = document.getElementById('resume');
const nextUnwatchedBtn = document.getElementById('next-unwatched');
const playlistTitleEl = document.getElementById('playlist-title');

const state = {
  tabId: null,
  playlistId: null,
  title: null,
  items: [],
  watchedIds: new Set(),
  lastWatched: null,
  currentVideoId: null,
  searchTerm: '',
  collapsedSeasons: new Set(),
  visibleItems: [],
  focusedIndex: -1,
  rowEls: []
};

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = 'status' + (kind ? ' ' + kind : '');
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function sendMessage(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch (err) {
    return { error: 'no_content_script', message: err.message };
  }
}

function collapseKey(season) {
  return season === 'unmatched' ? 'unmatched' : `s${season}`;
}

async function loadCollapsed(playlistId) {
  const key = `ui:collapsed:${playlistId}`;
  const result = await chrome.storage.local.get(key);
  state.collapsedSeasons = new Set(result[key] || []);
}

async function saveCollapsed() {
  if (!state.playlistId) return;
  const key = `ui:collapsed:${state.playlistId}`;
  await chrome.storage.local.set({ [key]: [...state.collapsedSeasons] });
}

function groupItems(items) {
  const seasons = new Map();
  const unmatched = [];

  for (const item of items) {
    if (item.season == null || item.episode == null) {
      unmatched.push(item);
      continue;
    }
    if (!seasons.has(item.season)) seasons.set(item.season, []);
    seasons.get(item.season).push(item);
  }

  const sortedSeasons = [...seasons.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([season, eps]) => ({
      season,
      episodes: eps.sort((a, b) => a.episode - b.episode)
    }));

  return { seasons: sortedSeasons, unmatched };
}

function filterItems(items, term) {
  if (!term) return items;
  const t = term.toLowerCase();
  return items.filter((i) => i.title.toLowerCase().includes(t));
}

function formatSE(item) {
  if (item.season == null || item.episode == null) return '—';
  const s = String(item.season).padStart(2, '0');
  const e = String(item.episode).padStart(2, '0');
  return `S${s}E${e}`;
}

function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function formatTotalRuntime(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m total`;
  return `${m}m total`;
}

function sortBySeasonEpisode(items) {
  return [...items].sort((a, b) => {
    const sa = a.season ?? Infinity;
    const sb = b.season ?? Infinity;
    if (sa !== sb) return sa - sb;
    const ea = a.episode ?? Infinity;
    const eb = b.episode ?? Infinity;
    if (ea !== eb) return ea - eb;
    return a.index - b.index;
  });
}

function findNextUnwatched() {
  const ordered = sortBySeasonEpisode(state.items);
  return ordered.find((i) => !state.watchedIds.has(i.videoId)) || null;
}

function findLastWatchedItem() {
  if (!state.lastWatched) return null;
  return state.items.find((i) => i.videoId === state.lastWatched) || null;
}

function render() {
  listEl.innerHTML = '';
  state.visibleItems = [];
  state.rowEls = [];

  const filtered = filterItems(state.items, state.searchTerm);
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent =
      state.items.length === 0 ? 'No playlist detected on this page.' : 'No matches.';
    listEl.appendChild(empty);
    countEl.textContent = '';
    runtimeEl.textContent = '';
    return;
  }

  const { seasons, unmatched } = groupItems(filtered);

  for (const { season, episodes } of seasons) {
    listEl.appendChild(renderSeason(`Season ${season}`, collapseKey(season), episodes));
  }
  if (unmatched.length > 0) {
    listEl.appendChild(renderSeason('Unmatched', collapseKey('unmatched'), unmatched));
  }

  const total = state.items.length;
  const shown = filtered.length;
  const watchedCount = state.items.filter((i) => state.watchedIds.has(i.videoId)).length;
  countEl.textContent =
    shown === total ? `${watchedCount}/${total} watched` : `${shown}/${total}`;

  const runtime = state.items.reduce((acc, i) => acc + (i.durationSeconds || 0), 0);
  runtimeEl.textContent = formatTotalRuntime(runtime);

  if (state.focusedIndex >= state.visibleItems.length) {
    state.focusedIndex = state.visibleItems.length - 1;
  }
  applyFocus();
}

function renderSeason(label, key, episodes) {
  const wrap = document.createElement('section');
  wrap.className = 'season' + (state.collapsedSeasons.has(key) ? ' collapsed' : '');

  const header = document.createElement('div');
  header.className = 'season-header';
  const watchedInSeason = episodes.filter((e) => state.watchedIds.has(e.videoId)).length;
  header.innerHTML = `<span>${label} · ${watchedInSeason}/${episodes.length}</span><span class="chev">▾</span>`;
  header.addEventListener('click', () => {
    if (state.collapsedSeasons.has(key)) state.collapsedSeasons.delete(key);
    else state.collapsedSeasons.add(key);
    saveCollapsed();
    render();
  });
  wrap.appendChild(header);

  const epsWrap = document.createElement('div');
  epsWrap.className = 'episodes';
  if (!state.collapsedSeasons.has(key)) {
    for (const ep of episodes) {
      const row = renderEpisode(ep);
      epsWrap.appendChild(row);
      state.visibleItems.push(ep);
      state.rowEls.push(row);
    }
  }
  wrap.appendChild(epsWrap);
  return wrap;
}

function renderEpisode(item) {
  const watched = state.watchedIds.has(item.videoId);
  const playing = item.videoId === state.currentVideoId;
  const lowConfidence = item.confidence === 'low' || item.confidence === 'medium';

  const row = document.createElement('div');
  row.className = 'episode';
  if (item.season == null) row.classList.add('unmatched');
  if (watched) row.classList.add('watched');
  if (playing) row.classList.add('playing');
  if (lowConfidence) row.classList.add('low-confidence');
  row.title = item.title + (lowConfidence ? ' (low-confidence parse)' : '');

  const mark = document.createElement('span');
  mark.className = 'mark';
  mark.textContent = watched ? '✓' : '';
  mark.title = watched ? 'Watched — click to unmark' : 'Mark as watched';
  mark.addEventListener('click', async (e) => {
    e.stopPropagation();
    await toggleWatched(item);
  });

  const se = document.createElement('span');
  se.className = 'se';
  se.textContent = formatSE(item) + (lowConfidence && item.season != null ? '?' : '');

  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = item.title;

  const duration = document.createElement('span');
  duration.className = 'duration';
  duration.textContent = formatDuration(item.durationSeconds);

  row.appendChild(mark);
  row.appendChild(se);
  row.appendChild(title);
  row.appendChild(duration);

  row.addEventListener('click', (e) => {
    const newTab = e.shiftKey || e.metaKey || e.ctrlKey || e.button === 1;
    jumpToItem(item, { newTab });
  });
  row.addEventListener('auxclick', (e) => {
    if (e.button === 1) {
      e.preventDefault();
      jumpToItem(item, { newTab: true });
    }
  });
  return row;
}

function applyFocus() {
  state.rowEls.forEach((row, i) => {
    if (i === state.focusedIndex) {
      row.classList.add('focused');
      row.scrollIntoView({ block: 'nearest' });
    } else {
      row.classList.remove('focused');
    }
  });
}

function moveFocus(delta) {
  if (state.visibleItems.length === 0) return;
  if (state.focusedIndex < 0) {
    state.focusedIndex = delta > 0 ? 0 : state.visibleItems.length - 1;
  } else {
    state.focusedIndex = Math.max(
      0,
      Math.min(state.visibleItems.length - 1, state.focusedIndex + delta)
    );
  }
  applyFocus();
}

function activateFocused(opts = {}) {
  if (state.focusedIndex < 0 || state.focusedIndex >= state.visibleItems.length) return;
  jumpToItem(state.visibleItems[state.focusedIndex], opts);
}

async function jumpToItem(item, { newTab = false } = {}) {
  if (!state.tabId || !state.playlistId) return;
  await sendMessage(state.tabId, {
    type: 'jumpTo',
    videoId: item.videoId,
    playlistId: state.playlistId,
    index: item.index,
    newTab
  });
  if (!newTab) window.close();
}

async function toggleWatched(item) {
  const watched = !state.watchedIds.has(item.videoId);
  const res = await sendMessage(state.tabId, {
    type: 'setWatched',
    playlistId: state.playlistId,
    videoId: item.videoId,
    watched
  });
  if (res?.watched) {
    state.watchedIds = new Set(res.watched.ids);
    state.lastWatched = res.watched.lastWatched;
  } else {
    if (watched) state.watchedIds.add(item.videoId);
    else state.watchedIds.delete(item.videoId);
  }
  render();
}

function findBySE(season, episode) {
  return state.items.find((i) => i.season === season && i.episode === episode);
}

function findByEpisodeAnySeason(episode) {
  const candidates = state.items.filter((i) => i.episode === episode);
  if (candidates.length === 0) return null;
  const inSeasonOne = candidates.find((i) => i.season === 1);
  return inSeasonOne || candidates[0];
}

async function load({ forceRefresh = false } = {}) {
  const tab = await getActiveTab();
  if (!tab || !tab.url || !/youtube\.com/.test(tab.url)) {
    setStatus('Open a YouTube playlist to use this extension.', 'error');
    state.items = [];
    render();
    return;
  }
  state.tabId = tab.id;

  setStatus(forceRefresh ? 'Re-scraping playlist…' : 'Loading playlist…');
  refreshBtn.disabled = true;

  const res = await sendMessage(tab.id, { type: 'getPlaylistInfo', forceRefresh });
  refreshBtn.disabled = false;

  if (res?.error === 'no_content_script') {
    setStatus('Reload the YouTube tab, then reopen this popup.', 'error');
    return;
  }
  if (res?.error === 'no_playlist') {
    setStatus('No playlist found on the current page.', 'error');
    state.items = [];
    render();
    return;
  }
  if (!res || !Array.isArray(res.items)) {
    setStatus('Could not read playlist.', 'error');
    return;
  }

  state.playlistId = res.playlistId;
  state.title = res.title || null;
  state.items = res.items;
  state.currentVideoId = res.currentVideoId || null;
  state.watchedIds = new Set(res.watched?.ids || []);
  state.lastWatched = res.watched?.lastWatched || null;

  await loadCollapsed(state.playlistId);

  playlistTitleEl.textContent = state.title || `Playlist ${state.playlistId}`;
  const cachedNote = res.cached ? ` · cached ${formatAge(res.scrapedAt)}` : '';
  setStatus(`${state.items.length} videos${cachedNote}`);

  updateActionButtons();
  render();
}

function updateActionButtons() {
  resumeBtn.disabled = !findLastWatchedItem();
  nextUnwatchedBtn.disabled = !findNextUnwatched();
}

function formatAge(ts) {
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return `${hrs}h ago`;
}

jumpEl.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const parsed = parseJumpInput(jumpEl.value);
  if (!parsed) {
    setStatus('Could not parse jump input. Try "S2E14", "2x14", or "14".', 'error');
    return;
  }
  let item = null;
  if (parsed.episodeOnly) {
    item = findByEpisodeAnySeason(parsed.episode);
  } else {
    item = findBySE(parsed.season, parsed.episode);
  }
  if (!item) {
    const label = parsed.episodeOnly
      ? `Episode ${parsed.episode}`
      : `S${parsed.season}E${parsed.episode}`;
    setStatus(`${label} not found in this playlist.`, 'error');
    return;
  }
  jumpToItem(item, { newTab: e.shiftKey });
});

searchEl.addEventListener('input', () => {
  state.searchTerm = searchEl.value;
  state.focusedIndex = -1;
  render();
});

refreshBtn.addEventListener('click', () => load({ forceRefresh: true }));

resumeBtn.addEventListener('click', () => {
  const item = findLastWatchedItem();
  if (item) jumpToItem(item);
});

nextUnwatchedBtn.addEventListener('click', () => {
  const item = findNextUnwatched();
  if (item) jumpToItem(item);
});

document.addEventListener('keydown', (e) => {
  const inInput = document.activeElement === jumpEl || document.activeElement === searchEl;

  if (e.key === 'Escape') {
    if (state.searchTerm || searchEl.value || jumpEl.value) {
      searchEl.value = '';
      jumpEl.value = '';
      state.searchTerm = '';
      state.focusedIndex = -1;
      render();
      e.preventDefault();
    }
    return;
  }

  if (e.key === '/' && !inInput) {
    searchEl.focus();
    searchEl.select();
    e.preventDefault();
    return;
  }

  if (e.key === 'ArrowDown') {
    moveFocus(1);
    e.preventDefault();
    return;
  }
  if (e.key === 'ArrowUp') {
    moveFocus(-1);
    e.preventDefault();
    return;
  }

  if (e.key === 'Enter' && !inInput) {
    activateFocused({ newTab: e.shiftKey });
    e.preventDefault();
    return;
  }

  if (e.key === 'n' && !inInput) {
    const item = findNextUnwatched();
    if (item) jumpToItem(item);
    e.preventDefault();
    return;
  }

  if (e.key === 'r' && !inInput) {
    const item = findLastWatchedItem();
    if (item) jumpToItem(item);
    e.preventDefault();
  }
});

load();

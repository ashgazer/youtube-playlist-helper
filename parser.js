const SE_PATTERNS = [
  { regex: /\[\s*S(\d{1,3})\s*[.\-:]?\s*E(\d{1,3})\s*\]/i, confidence: 'high' },
  { regex: /\bS(\d{1,3})\s*[.\-:]?\s*E(\d{1,3})\b/i, confidence: 'high' },
  { regex: /(?<![A-Za-z\d])(\d{1,3})x(\d{1,3})(?![A-Za-z\d])/, confidence: 'high' },
  {
    regex: /\bSeason\s+(\d{1,3})[^A-Za-z\d]{0,15}?(?:Episode|Ep\.?)\s+(\d{1,3})\b/i,
    confidence: 'high'
  },
  {
    regex: /\bPart\s+(\d{1,3})[^A-Za-z\d]{0,15}?(?:Episode|Ep\.?)\s+(\d{1,3})\b/i,
    confidence: 'medium'
  }
];

const LOOSE_SEASON = /\bSeason\s+(\d{1,3})\b/i;
const LOOSE_EPISODE = /\b(?:Episode|Ep\.?)\s+(\d{1,3})\b/i;

const EPISODE_ONLY_PATTERNS = [
  /\b(?:Episode|Ep)\.?\s*#?\s*(\d{1,3})\b/i,
  /\bEP(\d{1,3})\b/i,
  /\bCh(?:apter)?\.?\s+(\d{1,3})\b/i,
  /(?:^|[\s\-\|–])#(\d{1,3})\b/,
  /(?:^|\s)(\d{1,3})\.\s+\S/
];

function parseSE(title) {
  if (!title) return null;
  for (const { regex, confidence } of SE_PATTERNS) {
    const match = title.match(regex);
    if (match) {
      const season = parseInt(match[1], 10);
      const episode = parseInt(match[2], 10);
      if (Number.isFinite(season) && Number.isFinite(episode)) {
        return { season, episode, confidence };
      }
    }
  }

  const seasonMatch = title.match(LOOSE_SEASON);
  const episodeMatch = title.match(LOOSE_EPISODE);
  if (seasonMatch && episodeMatch) {
    return {
      season: parseInt(seasonMatch[1], 10),
      episode: parseInt(episodeMatch[1], 10),
      confidence: 'medium'
    };
  }
  return null;
}

function parseEpisodeOnly(title) {
  if (!title) return null;
  for (const pattern of EPISODE_ONLY_PATTERNS) {
    const match = title.match(pattern);
    if (match) {
      const episode = parseInt(match[1], 10);
      if (Number.isFinite(episode)) return { episode, confidence: 'low' };
    }
  }
  return null;
}

function parseJumpInput(input) {
  if (!input) return null;
  const trimmed = String(input).trim();
  const se = parseSE(trimmed);
  if (se) return { season: se.season, episode: se.episode };

  const bareEp = /^(\d{1,3})$/.exec(trimmed);
  if (bareEp) {
    return { season: null, episode: parseInt(bareEp[1], 10), episodeOnly: true };
  }

  const epOnly = parseEpisodeOnly(trimmed);
  if (epOnly) return { season: null, episode: epOnly.episode, episodeOnly: true };

  return null;
}

function inferSeasonsFromList(items) {
  const hasExplicitSeason = items.some((i) => i.season != null);
  if (hasExplicitSeason) return items;

  const guessedCount = items.filter((i) => i.episodeGuess != null).length;
  if (guessedCount === 0) return items;
  if (guessedCount < Math.max(2, items.length * 0.25)) return items;

  return items.map((item) => {
    if (item.season != null) return item;
    if (item.episodeGuess == null) return item;
    return {
      ...item,
      season: 1,
      episode: item.episodeGuess,
      confidence: item.confidence || 'low',
      inferredSeason: true
    };
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    parseSE,
    parseEpisodeOnly,
    parseJumpInput,
    inferSeasonsFromList
  };
}

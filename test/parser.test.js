const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseSE,
  parseEpisodeOnly,
  parseJumpInput,
  inferSeasonsFromList
} = require('../parser.js');

test('parseSE: canonical S2E14', () => {
  assert.deepEqual(parseSE('Show Name S2E14 Title'), {
    season: 2,
    episode: 14,
    confidence: 'high'
  });
});

test('parseSE: lowercase s02e14', () => {
  assert.deepEqual(parseSE('s02e14 the title'), {
    season: 2,
    episode: 14,
    confidence: 'high'
  });
});

test('parseSE: bracketed [S2:E14]', () => {
  assert.deepEqual(parseSE('Recap [S2:E14] - The Big One'), {
    season: 2,
    episode: 14,
    confidence: 'high'
  });
});

test('parseSE: 2x14 form', () => {
  assert.deepEqual(parseSE('Show 2x14 — Cliffhanger'), {
    season: 2,
    episode: 14,
    confidence: 'high'
  });
});

test('parseSE: "Season 2 Episode 14"', () => {
  assert.deepEqual(parseSE('Show — Season 2 Episode 14'), {
    season: 2,
    episode: 14,
    confidence: 'high'
  });
});

test('parseSE: "Season 2, Ep. 14"', () => {
  assert.deepEqual(parseSE('Show — Season 2, Ep. 14'), {
    season: 2,
    episode: 14,
    confidence: 'high'
  });
});

test('parseSE: Part as season (medium confidence)', () => {
  assert.deepEqual(parseSE('Show Part 2 Episode 14'), {
    season: 2,
    episode: 14,
    confidence: 'medium'
  });
});

test('parseSE: bare number is not enough', () => {
  assert.equal(parseSE('Just some title 14'), null);
});

test('parseSE: 2024 is not 20x24', () => {
  assert.equal(parseSE('Recap from 2024'), null);
});

test('parseSE: returns null for missing input', () => {
  assert.equal(parseSE(''), null);
  assert.equal(parseSE(null), null);
});

test('parseEpisodeOnly: "Episode 14"', () => {
  assert.deepEqual(parseEpisodeOnly('Show — Episode 14'), { episode: 14, confidence: 'low' });
});

test('parseEpisodeOnly: "Ep. 14"', () => {
  assert.deepEqual(parseEpisodeOnly('Show Ep. 14'), { episode: 14, confidence: 'low' });
});

test('parseEpisodeOnly: "EP14"', () => {
  assert.deepEqual(parseEpisodeOnly('My Show EP14'), { episode: 14, confidence: 'low' });
});

test('parseEpisodeOnly: "Chapter 7"', () => {
  assert.deepEqual(parseEpisodeOnly('Story - Chapter 7'), { episode: 7, confidence: 'low' });
});

test('parseEpisodeOnly: "#14"', () => {
  assert.deepEqual(parseEpisodeOnly('Show - #14 The Title'), { episode: 14, confidence: 'low' });
});

test('parseEpisodeOnly: "14. Title"', () => {
  assert.deepEqual(parseEpisodeOnly('14. The Hard Episode'), { episode: 14, confidence: 'low' });
});

test('parseJumpInput: S2E14', () => {
  assert.deepEqual(parseJumpInput('S2E14'), { season: 2, episode: 14 });
});

test('parseJumpInput: 2x14', () => {
  assert.deepEqual(parseJumpInput('2x14'), { season: 2, episode: 14 });
});

test('parseJumpInput: bare number', () => {
  assert.deepEqual(parseJumpInput('14'), { season: null, episode: 14, episodeOnly: true });
});

test('parseJumpInput: empty/garbage', () => {
  assert.equal(parseJumpInput(''), null);
  assert.equal(parseJumpInput('hello world'), null);
});

test('inferSeasonsFromList: promotes episode-only when no seasons known', () => {
  const items = [
    { videoId: 'a', season: null, episode: null, episodeGuess: 1 },
    { videoId: 'b', season: null, episode: null, episodeGuess: 2 },
    { videoId: 'c', season: null, episode: null, episodeGuess: 3 },
    { videoId: 'd', season: null, episode: null, episodeGuess: 4 }
  ];
  const out = inferSeasonsFromList(items);
  for (const item of out) {
    assert.equal(item.season, 1);
    assert.equal(item.inferredSeason, true);
  }
});

test('inferSeasonsFromList: leaves alone if explicit seasons present', () => {
  const items = [
    { videoId: 'a', season: 2, episode: 1 },
    { videoId: 'b', season: null, episode: null, episodeGuess: 2 }
  ];
  const out = inferSeasonsFromList(items);
  assert.equal(out[1].season, null);
});

test('inferSeasonsFromList: ignores when too few guesses', () => {
  const items = [
    { videoId: 'a', season: null, episode: null, episodeGuess: null },
    { videoId: 'b', season: null, episode: null, episodeGuess: null },
    { videoId: 'c', season: null, episode: null, episodeGuess: null },
    { videoId: 'd', season: null, episode: null, episodeGuess: 1 }
  ];
  const out = inferSeasonsFromList(items);
  assert.equal(out[3].season, null);
});

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  calcSpeedAdjustedTime,
  clampSpeed,
  cleanTrackTitle,
  computeAutoRewindSeconds,
  computeTracksBookProgress,
  extractFolderAndSection,
  formatDurationHuman,
  formatSpeed,
  formatTime,
  getTrackProgress,
  isCoverImageFile,
  isSupportedAudioFile,
  normalizeAudioMime,
  scoreCoverImage,
  sliderPosToSpeed,
  sortTextbookTracks,
  speedToSliderPos,
  stepSpeed,
} from '../src/formats.js';

import { getBookStatus, filterAndSortBooks } from '../src/views/library.js';
import {
  buildLibraryBackup,
  matchBackupTrackProgress,
  parseLibraryBackup,
  recordListeningSeconds,
  remapBackupBookmark,
  sanitizeBackupSettings,
} from '../src/backup.js';

import { extractAudioMetadata, parseID3v2, parseMP4Metadata } from '../src/metadata.js';

import {
  BOOKMARK_CATEGORIES,
  createBookmarkData,
  exportBookmarksToJSON,
  exportBookmarksToMarkdown,
  filterBookmarks,
  parseImportedBookmarksJSON,
  sortBookmarks,
} from '../src/bookmarks.js';

// --- formats.js tests ---

test('isSupportedAudioFile accepts common audiobook formats and rejects macOS junk files', () => {
  const valid = [
    'Chapter_01.mp3',
    'Biology/Unit 1/01.m4a',
    'Physics/02_Optics.m4b',
    'Lecture.ogg',
    'Notes.opus',
    'Studio.flac',
    'Recording.wav',
    'Stream.aac',
    'Audio.webm',
    'Archive.aiff',
  ];
  for (const name of valid) {
    assert.equal(isSupportedAudioFile(name), true, `Expected ${name} to be supported`);
  }

  assert.equal(isSupportedAudioFile('unknown.bin', 'audio/ogg'), true);
  assert.equal(isSupportedAudioFile('.DS_Store'), false);
  assert.equal(isSupportedAudioFile('Folder/._01.mp3'), false);
  assert.equal(isSupportedAudioFile('__MACOSX/01.mp3'), false);
  assert.equal(isSupportedAudioFile('notes.pdf'), false);
});

test('normalizeAudioMime maps audiobook extensions accurately', () => {
  assert.equal(normalizeAudioMime('book.m4b', ''), 'audio/mp4');
  assert.equal(normalizeAudioMime('ch1.m4a', ''), 'audio/mp4');
  assert.equal(normalizeAudioMime('ch1.mp3', ''), 'audio/mpeg');
  assert.equal(normalizeAudioMime('ch1.opus', ''), 'audio/opus');
  assert.equal(normalizeAudioMime('ch1.ogg', ''), 'audio/ogg');
  assert.equal(normalizeAudioMime('ch1.flac', ''), 'audio/flac');
  assert.equal(normalizeAudioMime('ch1.wav', ''), 'audio/wav');
  assert.equal(normalizeAudioMime('ch1.aac', ''), 'audio/aac');
});

test('cover image detection and scoring prioritizes cover/folder/front', () => {
  assert.equal(isCoverImageFile('cover.jpg'), true);
  assert.equal(isCoverImageFile('._cover.jpg'), false);
  assert.equal(isCoverImageFile('readme.txt'), false);

  assert.ok(scoreCoverImage('Book/cover.jpg') > scoreCoverImage('Book/folder.png'));
  assert.ok(scoreCoverImage('Book/folder.png') > scoreCoverImage('Book/diagram.png'));
});

test('sortTextbookTracks orders nested textbook folders and chapters naturally', () => {
  const shuffled = [
    { relativePath: 'Organic Chem/Part 2/Ch 1.m4a' },
    { relativePath: 'Organic Chem/Part 1/Ch 10.m4a' },
    { relativePath: 'Organic Chem/Part 1/Ch 2.m4a' },
    { relativePath: 'Organic Chem/Part 1/Ch 1.m4a' },
    { relativePath: 'Organic Chem/Part 10/Ch 1.m4a' },
  ];

  const sorted = sortTextbookTracks(shuffled).map((t) => t.relativePath);
  assert.deepEqual(sorted, [
    'Organic Chem/Part 1/Ch 1.m4a',
    'Organic Chem/Part 1/Ch 2.m4a',
    'Organic Chem/Part 1/Ch 10.m4a',
    'Organic Chem/Part 2/Ch 1.m4a',
    'Organic Chem/Part 10/Ch 1.m4a',
  ]);
});

test('cleanTrackTitle and extractFolderAndSection format textbook metadata cleanly', () => {
  assert.equal(cleanTrackTitle('01_Introduction_to_Cells.m4b'), '01 Introduction to Cells');
  assert.deepEqual(
    extractFolderAndSection('Organic Chem/Part 1/01_Intro.m4a'),
    { bookTitle: 'Organic Chem', section: 'Part 1' }
  );
  assert.deepEqual(
    extractFolderAndSection('Bio 101/01.mp3'),
    { bookTitle: 'Bio 101', section: '' }
  );
});

test('granular fractional speed helpers clamp, step without float drift, and format', () => {
  assert.equal(clampSpeed(1.375), 1.375);
  assert.equal(clampSpeed(0.1), 0.25);
  assert.equal(clampSpeed(5.5), 4.0);
  assert.equal(clampSpeed('1.375×'), 1.375);
  assert.equal(clampSpeed('bad'), 1.0);

  // Zero floating-point drift on 0.01 steps
  assert.equal(stepSpeed(1.0, 0.01), 1.01);
  assert.equal(stepSpeed(1.1, 0.01), 1.11);
  assert.equal(stepSpeed(1.14, 0.01), 1.15);
  assert.equal(stepSpeed(0.25, -0.01), 0.25);
  assert.equal(stepSpeed(4.0, 0.01), 4.0);
  assert.equal(stepSpeed(1.375, 0.005), 1.38);

  assert.equal(formatSpeed(1.0), '1.00×');
  assert.equal(formatSpeed(1.37), '1.37×');
  assert.equal(formatSpeed(1.375), '1.375×');
});

test('time formatting and speed-adjusted duration calculation', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(-5), '0:00');
  assert.equal(formatTime(Number.NaN), '0:00');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(3661), '1:01:01');

  assert.equal(formatDurationHuman(45), '45s');
  assert.equal(formatDurationHuman(2280), '38m');
  assert.equal(formatDurationHuman(15120), '4h 12m');

  assert.equal(calcSpeedAdjustedTime(150, 1.5), 100);
});

// --- metadata.js tests ---

function makeSyncsafe(val) {
  return [
    (val >> 21) & 0x7f,
    (val >> 14) & 0x7f,
    (val >> 7) & 0x7f,
    val & 0x7f,
  ];
}

function makeID3v23TextFrame(id, text) {
  const enc = new TextEncoder();
  const textBytes = enc.encode(text);
  const payload = new Uint8Array(1 + textBytes.length);
  payload[0] = 3; // UTF-8
  payload.set(textBytes, 1);

  const frame = new Uint8Array(10 + payload.length);
  frame.set(enc.encode(id), 0);
  const size = payload.length;
  frame[4] = (size >>> 24) & 0xff;
  frame[5] = (size >>> 16) & 0xff;
  frame[6] = (size >>> 8) & 0xff;
  frame[7] = size & 0xff;
  frame.set(payload, 10);
  return frame;
}

test('parseID3v2 extracts title, artist, album, and track number from synthetic ID3v2.3 buffer', () => {
  const frames = [
    makeID3v23TextFrame('TIT2', 'Cell Biology Ch 1'),
    makeID3v23TextFrame('TPE1', 'Dr. Ada Lovelace'),
    makeID3v23TextFrame('TALB', 'Molecular Biology'),
    makeID3v23TextFrame('TRCK', '3/12'),
  ];
  const bodySize = frames.reduce((s, f) => s + f.length, 0);
  const buf = new Uint8Array(10 + bodySize);
  buf.set([0x49, 0x44, 0x33, 3, 0, 0, ...makeSyncsafe(bodySize)], 0);

  let pos = 10;
  for (const f of frames) {
    buf.set(f, pos);
    pos += f.length;
  }

  const parsed = parseID3v2(buf);
  assert.equal(parsed.title, 'Cell Biology Ch 1');
  assert.equal(parsed.artist, 'Dr. Ada Lovelace');
  assert.equal(parsed.album, 'Molecular Biology');
  assert.equal(parsed.trackNumber, 3);
});

function makeMp4Atom(type, payloadBytes) {
  const size = 8 + payloadBytes.length;
  const out = new Uint8Array(size);
  out[0] = (size >>> 24) & 0xff;
  out[1] = (size >>> 16) & 0xff;
  out[2] = (size >>> 8) & 0xff;
  out[3] = size & 0xff;
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payloadBytes, 8);
  return out;
}

function concatBytes(arrays) {
  const total = arrays.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.length;
  }
  return out;
}

function makeIlstTextAtom(type, text) {
  const textBytes = new TextEncoder().encode(text);
  const dataPayload = new Uint8Array(8 + textBytes.length);
  dataPayload[3] = 1; // UTF-8 dataType
  dataPayload.set(textBytes, 8);
  return makeMp4Atom(type, makeMp4Atom('data', dataPayload));
}

test('parseMP4Metadata extracts title, artist, and album from synthetic M4A/M4B moov/udta/meta/ilst tree', () => {
  const ilst = makeMp4Atom(
    'ilst',
    concatBytes([
      makeIlstTextAtom('\xa9nam', 'Thermodynamics Intro'),
      makeIlstTextAtom('\xa9ART', 'Prof. Maxwell'),
      makeIlstTextAtom('\xa9alb', 'Physics Vol 2'),
    ])
  );
  // meta FullBox has 4 bytes version/flags before children
  const meta = makeMp4Atom('meta', concatBytes([new Uint8Array(4), ilst]));
  const udta = makeMp4Atom('udta', meta);
  const moov = makeMp4Atom('moov', udta);

  const parsed = parseMP4Metadata(moov);
  assert.equal(parsed.title, 'Thermodynamics Intro');
  assert.equal(parsed.artist, 'Prof. Maxwell');
  assert.equal(parsed.album, 'Physics Vol 2');
});

// --- bookmarks.js tests ---

test('bookmarks creation, sorting, filtering, Markdown export, and JSON round-trip', () => {
  const book = { id: 'b1', title: 'Linear Algebra', author: 'Prof. Strang' };
  const tracks = [
    { id: 't1', order: 0, title: 'Ch 1 Vectors' },
    { id: 't2', order: 1, title: 'Ch 2 Matrices' },
  ];

  const bm1 = createBookmarkData({
    book,
    track: tracks[1],
    time: 42,
    bookTime: 642,
    speed: 1.37,
    title: '',
    note: 'Orthogonal basis definition',
    category: 'definition',
  });
  bm1.createdAt = 1000;

  const bm2 = createBookmarkData({
    book,
    track: tracks[0],
    time: 125,
    bookTime: 125,
    speed: 1.25,
    title: 'Dot product identity',
    note: 'Important for midterm',
    category: 'exam',
  });
  bm2.createdAt = 2000;

  assert.equal(bm1.title, 'Ch 2 Matrices · 0:42');
  assert.ok(BOOKMARK_CATEGORIES[bm1.category]);

  const byPos = sortBookmarks([bm1, bm2], 'position');
  assert.equal(byPos[0].id, bm2.id);
  assert.equal(byPos[1].id, bm1.id);

  const byNewest = sortBookmarks([bm1, bm2], 'newest');
  assert.equal(byNewest[0].id, bm2.id);

  assert.equal(filterBookmarks([bm1, bm2], { category: 'exam' }).length, 1);
  assert.equal(filterBookmarks([bm1, bm2], { query: 'orthogonal' }).length, 1);

  const md = exportBookmarksToMarkdown(book, [bm1, bm2]);
  assert.match(md, /# Linear Algebra — Study Bookmarks/);
  assert.match(md, /## Ch 1 Vectors/);
  assert.match(md, /\[2:05\]/);
  assert.match(md, /1\.37×/);

  const json = exportBookmarksToJSON(book, [bm1, bm2]);
  const reimported = parseImportedBookmarksJSON(json, 'b1', tracks);
  assert.equal(reimported.length, 2);
  assert.equal(reimported[0].trackId, 't1');
  assert.equal(reimported[1].trackId, 't2');
  assert.equal(reimported[1].note, 'Orthogonal basis definition');
});

test('computeAutoRewindSeconds scales rewind gently with pause duration', () => {
  assert.equal(computeAutoRewindSeconds(0), 0);
  assert.equal(computeAutoRewindSeconds(9_500), 0);
  assert.equal(computeAutoRewindSeconds(10_000), 1);
  assert.equal(computeAutoRewindSeconds(45_000), 1);
  assert.equal(computeAutoRewindSeconds(60_000), 2);
  assert.equal(computeAutoRewindSeconds(599_000), 2);
  assert.equal(computeAutoRewindSeconds(600_000), 5);
  assert.equal(computeAutoRewindSeconds(Number.NaN), 0);
});

test('getBookStatus and filterAndSortBooks classify, filter, and sort textbooks', () => {
  const unstarted = {
    id: 'b1',
    title: 'Zebra Anatomy',
    author: 'Dr. Z',
    totalDuration: 1000,
    bookTime: 0,
    currentTrackIndex: 0,
    currentTime: 0,
    lastPlayedAt: 100,
  };
  const inProgress = {
    id: 'b2',
    title: 'Algorithms',
    author: 'Cormen',
    totalDuration: 2000,
    bookTime: 500,
    currentTrackIndex: 1,
    currentTime: 120,
    lastPlayedAt: 300,
  };
  const completed = {
    id: 'b3',
    title: 'Calculus',
    author: 'Stewart',
    totalDuration: 1500,
    bookTime: 1500,
    completed: true,
    lastPlayedAt: 200,
  };

  assert.equal(getBookStatus(unstarted), 'unstarted');
  assert.equal(getBookStatus(inProgress), 'in-progress');
  assert.equal(getBookStatus(completed), 'completed');
  // A long book at a rounded 99% still has minutes left; it is not finished
  // (Listen Again on a "completed" book resets all progress)
  const nearlyDone = { totalDuration: 20 * 3600, bookTime: 20 * 3600 * 0.986, currentTime: 10 };
  assert.equal(getBookStatus(nearlyDone), 'in-progress');
  assert.equal(getBookStatus({ totalDuration: 1000, bookTime: 997, currentTime: 10 }), 'completed');

  const all = [unstarted, inProgress, completed];
  assert.deepEqual(
    filterAndSortBooks(all, { filter: 'in-progress' }).map((b) => b.id),
    ['b2']
  );
  assert.deepEqual(
    filterAndSortBooks(all, { filter: 'completed' }).map((b) => b.id),
    ['b3']
  );
  assert.deepEqual(
    filterAndSortBooks(all, { query: 'cormen' }).map((b) => b.id),
    ['b2']
  );
  assert.deepEqual(
    filterAndSortBooks(all, { sort: 'title' }).map((b) => b.id),
    ['b2', 'b3', 'b1']
  );
  assert.deepEqual(
    filterAndSortBooks(all, { sort: 'progress' }).map((b) => b.id),
    ['b3', 'b2', 'b1']
  );
  assert.deepEqual(
    filterAndSortBooks(all, { sort: 'duration' }).map((b) => b.id),
    ['b2', 'b3', 'b1']
  );
});

test('recordListeningSeconds tracks daily totals and multi-day streaks accurately', () => {
  let stats = recordListeningSeconds(null, 120, '2026-11-25');
  assert.equal(stats.totalSeconds, 120);
  assert.equal(stats.todaySeconds, 120);
  assert.equal(stats.streakDays, 1);

  stats = recordListeningSeconds(stats, 60, '2026-11-25');
  assert.equal(stats.totalSeconds, 180);
  assert.equal(stats.todaySeconds, 180);
  assert.equal(stats.streakDays, 1);

  // Next consecutive day increments streak and resets todaySeconds
  stats = recordListeningSeconds(stats, 45, '2026-11-26');
  assert.equal(stats.totalSeconds, 225);
  assert.equal(stats.todaySeconds, 45);
  assert.equal(stats.streakDays, 2);

  // Gap of >1 day resets streak on check (delta=0)
  const lapsed = recordListeningSeconds(stats, 0, '2026-11-28');
  assert.equal(lapsed.streakDays, 0);
  assert.equal(lapsed.todaySeconds, 0);
  assert.equal(lapsed.totalSeconds, 225);
});

test('buildLibraryBackup and parseLibraryBackup round-trip and validate schema', () => {
  const json = buildLibraryBackup({
    books: [{ id: 'b1', title: 'Physics', currentTrackIndex: 2, currentTime: 45, playbackRate: 1.4 }],
    bookmarks: [{ id: 'bm1', bookId: 'b1', trackOrder: 2, time: 30, title: 'Key law', category: 'exam' }],
    settings: { theme: 'light', skipBackSeconds: 10 },
  });

  const restored = parseLibraryBackup(json);
  assert.equal(restored.books.length, 1);
  assert.equal(restored.bookmarks.length, 1);
  assert.equal(restored.bookmarks[0].bookTitle, 'Physics');
  assert.equal(restored.settings.skipBackSeconds, 10);

  assert.throws(() => parseLibraryBackup('not json'), /not valid JSON/);
  assert.throws(() => parseLibraryBackup(JSON.stringify({ schemaVersion: 99 })), /Unsupported/);
});

test('getTrackProgress and computeTracksBookProgress track each audio file independently', () => {
  const tracks = [
    { id: 't1', duration: 100, currentTime: 0, completed: false },
    { id: 't2', duration: 200, currentTime: 50, completed: false },
    { id: 't3', duration: 100, currentTime: 30, completed: false },
  ];

  // Jumping to Track 3 at 30s does NOT mark Track 1 or Track 2 completed
  assert.deepEqual(getTrackProgress(tracks[0]), {
    listened: 0,
    duration: 100,
    percent: 0,
    completed: false,
  });
  assert.deepEqual(getTrackProgress(tracks[1]), {
    listened: 50,
    duration: 200,
    percent: 25,
    completed: false,
  });

  const bookProg = computeTracksBookProgress(tracks, 2, 30, 100);
  assert.equal(bookProg.currentBookTime, 80); // 0 + 50 + 30
  assert.equal(bookProg.totalDuration, 400);
  assert.equal(bookProg.remainingBookTime, 320);
  assert.equal(bookProg.completedCount, 0);
  assert.equal(bookProg.allCompleted, false);

  // Completing Track 3 alone keeps allCompleted false
  tracks[2].completed = true;
  const partialDone = computeTracksBookProgress(tracks, 2, 100, 100);
  assert.equal(partialDone.currentBookTime, 150); // 0 + 50 + 100
  assert.equal(partialDone.completedCount, 1);
  assert.equal(partialDone.allCompleted, false);

  // Completing all tracks sets allCompleted true
  tracks[0].completed = true;
  tracks[1].completed = true;
  const allDone = computeTracksBookProgress(tracks, 2, 100, 100);
  assert.equal(allDone.currentBookTime, 400);
  assert.equal(allDone.completedCount, 3);
  assert.equal(allDone.allCompleted, true);
});

test('backup restore: settings are whitelisted and validated', () => {
  const clean = sanitizeBackupSettings({
    theme: 'neon',
    autoRewind: false,
    voiceBoost: 'yes',
    skipBackSeconds: 10,
    skipForwardSeconds: 9999,
    lastPlaybackRate: 9,
    pinnedSpeeds: [1.5, 'x', 1.5, 0.1],
    librarySort: 'evil',
    lastOpenBookId: 'injected',
    somethingElse: { a: 1 },
  });
  assert.deepEqual(clean, {
    autoRewind: false,
    skipBackSeconds: 10,
    lastPlaybackRate: 4,
    pinnedSpeeds: [0.25, 1.5],
  });
});

test('backup round-trips per-file progress and remaps bookmarks onto re-imported tracks', () => {
  const books = [{ id: 'old-book', title: 'Physics', trackCount: 2, totalDuration: 200 }];
  const oldTracks = [
    { id: 'old-t1', order: 0, fileName: '01.mp3', title: 'Ch 1', duration: 100, currentTime: 100, completed: true },
    { id: 'old-t2', order: 1, fileName: '02.mp3', title: 'Ch 2', duration: 100, currentTime: 42, completed: false },
  ];
  const json = buildLibraryBackup({
    books,
    bookmarks: [{ id: 'bm1', bookId: 'old-book', trackId: 'old-t2', trackOrder: 1, trackTitle: 'Ch 2', time: 40, title: 'Key idea' }],
    settings: {},
    tracksByBook: new Map([['old-book', oldTracks]]),
  });
  const parsed = parseLibraryBackup(json);

  // Same files re-imported: new ids, and listed in a different order
  const newTracks = [
    { id: 'new-t2', order: 1, fileName: '02.mp3', title: 'Ch 2', duration: 100 },
    { id: 'new-t1', order: 0, fileName: '01.mp3', title: 'Ch 1', duration: 100 },
  ];
  const progress = matchBackupTrackProgress(parsed.books[0].tracks, newTracks);
  assert.deepEqual(progress, [
    { id: 'new-t1', currentTime: 100, completed: true },
    { id: 'new-t2', currentTime: 42, completed: false },
  ]);

  const bm = remapBackupBookmark(parsed.bookmarks[0], 'new-book', newTracks);
  assert.equal(bm.bookId, 'new-book');
  assert.equal(bm.trackId, 'new-t2');
  assert.equal(bm.trackOrder, 1);
  assert.equal(bm.time, 40);
});

test('backup matching distinguishes duplicate basenames in nested folders and remapBookmark prefers title over stale order', () => {
  const books = [{ id: 'b-nested', title: 'Course', trackCount: 2, totalDuration: 200 }];
  const oldTracks = [
    { id: 't-u1', order: 0, fileName: '01.mp3', relativePath: 'Unit 1/01.mp3', title: 'Unit 1 Intro', duration: 100, currentTime: 80, completed: false },
    { id: 't-u2', order: 1, fileName: '01.mp3', relativePath: 'Unit 2/01.mp3', title: 'Unit 2 Intro', duration: 100, currentTime: 100, completed: true },
  ];
  const json = buildLibraryBackup({
    books,
    bookmarks: [
      { id: 'bm-u2', bookId: 'b-nested', trackId: 't-u2', trackOrder: 1, trackTitle: 'Unit 2 Intro', time: 15, category: 'bad-category', title: 'Note' },
    ],
    settings: {},
    tracksByBook: new Map([['b-nested', oldTracks]]),
  });
  const parsed = parseLibraryBackup(json);

  // Nested tracks + duplicate track list in different array order
  const targetTracks = [
    { id: 'new-u1', order: 0, fileName: '01.mp3', relativePath: 'Unit 1/01.mp3', title: 'Unit 1 Intro', duration: 100 },
    { id: 'new-u2', order: 1, fileName: '01.mp3', relativePath: 'Unit 2/01.mp3', title: 'Unit 2 Intro', duration: 100 },
  ];
  const progress = matchBackupTrackProgress(parsed.books[0].tracks, targetTracks);
  assert.deepEqual(progress, [
    { id: 'new-u1', currentTime: 80, completed: false },
    { id: 'new-u2', currentTime: 100, completed: true },
  ]);

  // Simulate tracks reordered so Unit 2 Intro is now order 0
  const reorderedTracks = [
    { id: 'new-u2', order: 0, fileName: '01.mp3', relativePath: 'Unit 2/01.mp3', title: 'Unit 2 Intro', duration: 100 },
    { id: 'new-u1', order: 1, fileName: '01.mp3', relativePath: 'Unit 1/01.mp3', title: 'Unit 1 Intro', duration: 100 },
  ];
  const bm = remapBackupBookmark(parsed.bookmarks[0], 'new-book', reorderedTracks);
  assert.equal(bm.trackId, 'new-u2');
  assert.equal(bm.trackOrder, 0);
  assert.equal(bm.category, 'important');
});

test('extractAudioMetadata extracts metadata and chpl chapters when MP4 moov atom exceeds 16 MB', async () => {
  const ilst = makeMp4Atom(
    'ilst',
    concatBytes([
      makeIlstTextAtom('\xa9nam', 'Big M4B Book'),
      makeIlstTextAtom('\xa9ART', 'Prof. Large'),
      makeIlstTextAtom('\xa9alb', 'Extended Edition'),
    ])
  );
  const meta = makeMp4Atom('meta', concatBytes([new Uint8Array(4), ilst]));

  // Nero chpl atom (version 0: 4B FullBox + 1B reserved + 1B count, then 8B start100ns + 1B titleLen + title)
  const chTitle = new TextEncoder().encode('Chapter One');
  const chplPayload = new Uint8Array(6 + 9 + chTitle.length);
  chplPayload[5] = 1; // count = 1
  // start = 50_000_000 (5s in 100ns units) -> big-endian uint64 across bytes 6..13
  chplPayload[10] = (50_000_000 >>> 24) & 0xff;
  chplPayload[11] = (50_000_000 >>> 16) & 0xff;
  chplPayload[12] = (50_000_000 >>> 8) & 0xff;
  chplPayload[13] = 50_000_000 & 0xff;
  chplPayload[14] = chTitle.length;
  chplPayload.set(chTitle, 15);
  const chpl = makeMp4Atom('chpl', chplPayload);
  const udta = makeMp4Atom('udta', concatBytes([meta, chpl]));

  const ftyp = makeMp4Atom('ftyp', new Uint8Array(8));
  const trakSize = 17 * 1024 * 1024;
  const moovSize = 8 + trakSize + udta.length;
  const udtaOffset = ftyp.length + 8 + trakSize;
  const totalSize = ftyp.length + moovSize;

  const makeHeader = (size, type) => {
    const b = new Uint8Array(8);
    b[0] = (size >>> 24) & 0xff;
    b[1] = (size >>> 16) & 0xff;
    b[2] = (size >>> 8) & 0xff;
    b[3] = size & 0xff;
    for (let i = 0; i < 4; i++) b[4 + i] = type.charCodeAt(i);
    return b;
  };

  const moovHeader = makeHeader(moovSize, 'moov');
  const trakHeader = makeHeader(trakSize, 'trak');

  // Virtual sliceable file matching File interface without allocating 17 MB in RAM
  const virtualFile = {
    name: 'large.m4b',
    size: totalSize,
    slice(start = 0, end = totalSize) {
      const s = Math.max(0, start);
      const e = Math.min(totalSize, end);
      const buf = new Uint8Array(Math.max(0, e - s));
      const writeRange = (segStart, segBytes) => {
        const overlapStart = Math.max(s, segStart);
        const overlapEnd = Math.min(e, segStart + segBytes.length);
        if (overlapEnd > overlapStart) {
          buf.set(segBytes.subarray(overlapStart - segStart, overlapEnd - segStart), overlapStart - s);
        }
      };
      writeRange(0, ftyp);
      writeRange(ftyp.length, moovHeader);
      writeRange(ftyp.length + 8, trakHeader);
      writeRange(udtaOffset, udta);
      return {
        async arrayBuffer() {
          return buf.buffer;
        },
      };
    },
  };

  const extracted = await extractAudioMetadata(virtualFile);
  assert.equal(extracted.title, 'Big M4B Book');
  assert.equal(extracted.artist, 'Prof. Large');
  assert.equal(extracted.album, 'Extended Edition');
  assert.equal(extracted.chapters?.length, 1);
  assert.equal(extracted.chapters[0].title, 'Chapter One');
  assert.equal(extracted.chapters[0].startTime, 5);
});

test('parseImportedBookmarksJSON preserves embedded .m4b chapter suffixes and matches reordered tracks by title', () => {
  const tracks = [
    { id: 't-new-2', order: 0, title: 'Part 2' },
    { id: 't-new-1', order: 1, title: 'Part 1' },
  ];
  const json = JSON.stringify({
    schemaVersion: 1,
    bookmarks: [
      {
        trackOrder: 0,
        trackTitle: 'Part 1 — 1.2 Limits',
        time: 90,
        bookTime: 90,
        speed: 1.5,
        title: 'Epsilon-Delta',
        note: 'Proof',
        category: 'definition',
      },
    ],
  });
  const imported = parseImportedBookmarksJSON(json, 'book-1', tracks);
  assert.equal(imported.length, 1);
  assert.equal(imported[0].trackId, 't-new-1');
  assert.equal(imported[0].trackOrder, 1);
  assert.equal(imported[0].trackTitle, 'Part 1 — 1.2 Limits');
});

test('piecewise speed slider maps 0.75x-2.25x smoothly with 1.00x at 25%', () => {
  assert.equal(speedToSliderPos(0.25), 0);
  assert.equal(speedToSliderPos(0.75), 15);
  assert.equal(speedToSliderPos(1.0), 25);
  assert.equal(speedToSliderPos(1.5), 45);
  assert.equal(speedToSliderPos(2.25), 75);
  assert.equal(speedToSliderPos(4.0), 100);

  assert.equal(sliderPosToSpeed(0), 0.25);
  assert.equal(sliderPosToSpeed(15), 0.75);
  assert.equal(sliderPosToSpeed(25), 1.0);
  assert.equal(sliderPosToSpeed(25.2), 1.0); // gentle snap around 1.00×
  assert.equal(sliderPosToSpeed(45), 1.5);
  assert.equal(sliderPosToSpeed(75), 2.25);
  assert.equal(sliderPosToSpeed(100), 4.0);
});


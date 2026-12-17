import { clampSpeed, formatSpeed, formatTime } from './formats.js';
import { BOOKMARK_CATEGORIES } from './bookmarks.js';

export function getLocalDateKey(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDateKeyToUtcMs(dateKey) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateKey || ''));
  if (!match) return null;
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export function recordListeningSeconds(stats, deltaSeconds = 0, dateKey = getLocalDateKey()) {
  const base = stats && typeof stats === 'object' ? stats : {};
  let totalSeconds = Math.max(0, Number(base.totalSeconds) || 0);
  let todayDate = typeof base.todayDate === 'string' && base.todayDate ? base.todayDate : dateKey;
  let todaySeconds = Math.max(0, Number(base.todaySeconds) || 0);
  let streakDays = Math.max(0, Math.floor(Number(base.streakDays) || 0));
  let lastActiveDate = typeof base.lastActiveDate === 'string' ? base.lastActiveDate : '';

  if (todayDate !== dateKey) {
    todayDate = dateKey;
    todaySeconds = 0;
  }

  const delta = Math.max(0, Number(deltaSeconds) || 0);
  const lastMs = parseDateKeyToUtcMs(lastActiveDate);
  const curMs = parseDateKeyToUtcMs(dateKey);
  const dayDiff = lastMs !== null && curMs !== null ? Math.round((curMs - lastMs) / 86_400_000) : null;

  if (delta > 0) {
    totalSeconds += delta;
    todaySeconds += delta;
    if (!lastActiveDate) {
      streakDays = 1;
    } else if (dayDiff === 0) {
      streakDays = Math.max(1, streakDays);
    } else if (dayDiff === 1) {
      streakDays += 1;
    } else if (dayDiff === null || dayDiff > 1) {
      streakDays = 1;
    }
    lastActiveDate = dateKey;
  } else if (dayDiff !== null && dayDiff > 1) {
    streakDays = 0;
  }

  return {
    totalSeconds,
    todayDate,
    todaySeconds,
    streakDays,
    lastActiveDate,
  };
}

const BACKUP_SETTING_KEYS = [
  'theme',
  'pinnedSpeeds',
  'preservesPitch',
  'autoRewind',
  'voiceBoost',
  'skipBackSeconds',
  'skipForwardSeconds',
  'librarySort',
  'lastPlaybackRate',
  'speedConsoleOpen',
  'listeningStats',
];

const LIBRARY_SORTS = new Set(['recent', 'title', 'progress', 'duration']);

/**
 * Keep only known settings with valid values. A backup file is user-supplied
 * input, so unknown keys and wrongly typed values are dropped, not stored.
 */
export function sanitizeBackupSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  if (src.theme === 'light' || src.theme === 'dark') out.theme = src.theme;
  for (const key of ['preservesPitch', 'autoRewind', 'voiceBoost', 'speedConsoleOpen']) {
    if (typeof src[key] === 'boolean') out[key] = src[key];
  }
  for (const key of ['skipBackSeconds', 'skipForwardSeconds']) {
    const n = Math.round(Number(src[key]));
    if (Number.isFinite(n) && n >= 5 && n <= 120) out[key] = n;
  }
  if (typeof src.lastPlaybackRate === 'number' && Number.isFinite(src.lastPlaybackRate)) {
    out.lastPlaybackRate = clampSpeed(src.lastPlaybackRate);
  }
  if (Array.isArray(src.pinnedSpeeds)) {
    const speeds = [...new Set(
      src.pinnedSpeeds.filter((v) => typeof v === 'number' && Number.isFinite(v)).map(clampSpeed)
    )].sort((a, b) => a - b).slice(0, 12);
    if (speeds.length > 0) out.pinnedSpeeds = speeds;
  }
  if (typeof src.librarySort === 'string' && LIBRARY_SORTS.has(src.librarySort)) {
    out.librarySort = src.librarySort;
  }
  if (src.listeningStats && typeof src.listeningStats === 'object') {
    out.listeningStats = recordListeningSeconds(src.listeningStats, 0);
  }
  return out;
}

/**
 * Pair each backed-up track's progress with a track in the restored book,
 * matching by file name first (stable across re-imports), then by position.
 * Returns [{ id, currentTime, completed }] for tracks that matched.
 */
export function matchBackupTrackProgress(backupTracks, targetTracks) {
  if (!Array.isArray(backupTracks) || !Array.isArray(targetTracks)) return [];
  const used = new Set();
  const result = [];

  for (const bt of backupTracks) {
    const btRel = String(bt?.relativePath || '').trim().toLowerCase();
    const btName = String(bt?.fileName || '').trim().toLowerCase();
    const btTitle = String(bt?.title || '').trim().toLowerCase();
    const btOrder = bt?.order;

    let target = null;
    if (btRel) {
      target = targetTracks.find((t) => !used.has(t.id) && String(t.relativePath || '').trim().toLowerCase() === btRel);
    }
    if (!target && btName && btOrder !== undefined && btOrder !== null) {
      target = targetTracks.find(
        (t, idx) => !used.has(t.id) && (t.order ?? idx) === btOrder && String(t.fileName || '').trim().toLowerCase() === btName
      );
    }
    if (!target && btName) {
      target = targetTracks.find((t) => !used.has(t.id) && String(t.fileName || '').trim().toLowerCase() === btName);
    }
    if (!target && btOrder !== undefined && btOrder !== null) {
      target = targetTracks.find((t, idx) => !used.has(t.id) && (t.order ?? idx) === btOrder);
    }
    if (!target && btTitle) {
      target = targetTracks.find((t) => !used.has(t.id) && String(t.title || '').trim().toLowerCase() === btTitle);
    }

    if (!target) continue;
    used.add(target.id);
    const dur = Number(target.duration) || 0;
    const time = Math.max(0, Number(bt.currentTime) || 0);
    result.push({
      id: target.id,
      currentTime: dur > 0 ? Math.min(time, dur) : time,
      completed: Boolean(bt.completed),
    });
  }
  return result;
}

/**
 * Point a backed-up bookmark at a track of the restored book. Track ids differ
 * when the audio was re-imported, so fall back to title, then position.
 */
export function remapBackupBookmark(bm, targetBookId, targetTracks = []) {
  const bmTitleLower = String(bm.trackTitle || '').trim().toLowerCase();
  const track =
    targetTracks.find((t) => t.id === bm.trackId) ||
    (bmTitleLower ? targetTracks.find((t) => String(t.title || '').trim().toLowerCase() === bmTitleLower) : null) ||
    (bmTitleLower ? targetTracks.find((t) => t.title && bmTitleLower.startsWith(`${String(t.title).trim().toLowerCase()} — `)) : null) ||
    targetTracks.find((t, i) => (t.order ?? i) === bm.trackOrder) ||
    (targetTracks.length > 0
      ? targetTracks[Math.max(0, Math.min(Number(bm.trackOrder) || 0, targetTracks.length - 1))]
      : null);
  const now = Date.now();
  const time = Math.max(0, Number(bm.time) || 0);
  const category = BOOKMARK_CATEGORIES[bm.category] ? bm.category : 'important';
  return {
    id: typeof bm.id === 'string' && bm.id ? bm.id : `bm-${now}-${Math.random().toString(36).slice(2, 10)}`,
    bookId: targetBookId,
    trackId: track?.id || '',
    trackOrder: track ? (track.order ?? targetTracks.indexOf(track)) : (Number(bm.trackOrder) || 0),
    trackTitle: String(bm.trackTitle || track?.title || 'Chapter'),
    time,
    bookTime: Math.max(0, Number(bm.bookTime) || time),
    speed: Number(bm.speed) || 1.0,
    title: String(bm.title || '').trim() || `${bm.trackTitle || 'Chapter'} · ${formatTime(time)}`,
    note: String(bm.note || ''),
    category,
    createdAt: Number(bm.createdAt) || now,
    updatedAt: Number(bm.updatedAt) || now,
  };
}

export function buildLibraryBackup({ books = [], bookmarks = [], settings = {}, tracksByBook = new Map() } = {}) {
  const booksById = new Map((books || []).map((b) => [b.id, b]));
  const safeSettings = {};
  for (const key of BACKUP_SETTING_KEYS) {
    if (settings && settings[key] !== undefined) {
      safeSettings[key] = settings[key];
    }
  }

  const exportedBooks = (books || []).map((b) => ({
    id: b.id,
    title: b.title || '',
    author: b.author || '',
    trackCount: b.trackCount || 0,
    totalDuration: b.totalDuration || 0,
    currentTrackIndex: b.currentTrackIndex || 0,
    currentTime: b.currentTime || 0,
    bookTime: b.bookTime || 0,
    playbackRate: b.playbackRate || 1.0,
    completed: Boolean(b.completed),
    lastPlayedAt: b.lastPlayedAt || 0,
    // Per-file progress: book progress is computed from these since per-track tracking
    tracks: (tracksByBook.get(b.id) || []).map((t, i) => ({
      order: t.order ?? i,
      fileName: t.fileName || '',
      relativePath: t.relativePath || '',
      title: t.title || '',
      currentTime: Math.max(0, Number(t.currentTime) || 0),
      completed: Boolean(t.completed),
    })),
  }));

  const exportedBookmarks = (bookmarks || []).map((bm) => {
    const book = booksById.get(bm.bookId);
    return {
      id: bm.id,
      bookId: bm.bookId,
      bookTitle: book?.title || '',
      trackId: bm.trackId || '',
      trackOrder: bm.trackOrder ?? 0,
      trackTitle: bm.trackTitle || 'Chapter',
      time: Math.max(0, Number(bm.time) || 0),
      bookTime: Math.max(0, Number(bm.bookTime) || 0),
      speed: Number(bm.speed) || 1.0,
      title: bm.title || `${bm.trackTitle || 'Chapter'} · ${formatTime(bm.time || 0)}`,
      note: bm.note || '',
      category: bm.category || 'important',
      createdAt: bm.createdAt || Date.now(),
      updatedAt: bm.updatedAt || Date.now(),
    };
  });

  return JSON.stringify(
    {
      schemaVersion: 1,
      app: 'Lectio',
      exportedAt: new Date().toISOString(),
      settings: safeSettings,
      books: exportedBooks,
      bookmarks: exportedBookmarks,
      summary: {
        bookCount: exportedBooks.length,
        bookmarkCount: exportedBookmarks.length,
        speedNote: formatSpeed(safeSettings.lastPlaybackRate || 1.0),
      },
    },
    null,
    2
  );
}

export function parseLibraryBackup(jsonString) {
  let parsed;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Backup file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object' || parsed.schemaVersion !== 1) {
    throw new Error('Unsupported or invalid Lectio backup schema.');
  }

  if (!Array.isArray(parsed.books) || !Array.isArray(parsed.bookmarks)) {
    throw new Error('Backup file is missing books or bookmarks arrays.');
  }

  return {
    settings: sanitizeBackupSettings(parsed.settings),
    books: parsed.books,
    bookmarks: parsed.bookmarks,
  };
}

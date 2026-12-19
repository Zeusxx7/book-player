import {
  AUDIO_ACCEPT_STRING,
  clampSpeed,
  computeTracksBookProgress,
  DEFAULT_SPEED,
  formatDurationHuman,
  formatSpeed,
  formatTime,
} from './formats.js';
import {
  deleteBook,
  deleteBookmark,
  deleteTrack,
  getAllBookmarks,
  getAllBooks,
  getAllSettings,
  getBook,
  getBookmarksForBook,
  getTracksForBook,
  putBookmark,
  requestPersistentStorage,
  resetTracksProgress,
  setSetting,
  updateBook,
  updateTrack,
  updateTracksOrder,
} from './db.js';
import {
  buildLibraryBackup,
  getLocalDateKey,
  matchBackupTrackProgress,
  parseLibraryBackup,
  recordListeningSeconds,
  remapBackupBookmark,
} from './backup.js';
import {
  collectFilesFromDataTransfer,
  findDuplicateBook,
  importFiles,
  normalizeInputFileList,
  pickDirectoryWithNativeAPI,
} from './importer.js';
import { isVoiceBoostSupported, LectioPlayer } from './player.js';
import {
  createBookmarkData,
  exportBookmarksToJSON,
  exportBookmarksToMarkdown,
  parseImportedBookmarksJSON,
} from './bookmarks.js';
import { downloadTextFile, ICONS, showToast } from './ui-utils.js';
import { initModals } from './modals.js';
import { initShortcuts } from './shortcuts.js';
import { createLibraryView, getBookStatus } from './views/library.js';
import { createPlayerView } from './views/player.js';

const player = new LectioPlayer();

const state = {
  view: 'library',
  books: [],
  bookmarkCountsByBook: new Map(),
  activeBookBookmarks: [],
  libraryQuery: '',
  libraryFilter: 'all',
  librarySort: 'recent',
  chapterQuery: '',
  bookmarkQuery: '',
  bookmarkCategory: 'all',
  bookmarkSort: 'position',
  activeTab: 'chapters',
  managingChapters: false,
  pinnedSpeeds: [1.15, 1.35, 1.65],
  theme: 'dark',
  listeningStats: recordListeningSeconds(null, 0),
  deferredInstallPrompt: null,
  onPinnedSpeedsChange: (next) => {
    setSetting('pinnedSpeeds', next).catch(() => {});
  },
};

const els = {
  fatalErrorBanner: document.getElementById('fatalErrorBanner'),
  fatalErrorText: document.getElementById('fatalErrorText'),
  retryInitBtn: document.getElementById('retryInitBtn'),

  brandBtn: document.getElementById('brandBtn'),
  navLibraryBtn: document.getElementById('navLibraryBtn'),
  navPlayerBtn: document.getElementById('navPlayerBtn'),
  installAppBtn: document.getElementById('installAppBtn'),
  shortcutsBtn: document.getElementById('shortcutsBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  themeToggleBtn: document.getElementById('themeToggleBtn'),
  themeIcon: document.getElementById('themeIcon'),

  folderInput: document.getElementById('folderInput'),
  filesInput: document.getElementById('filesInput'),
  appendFolderInput: document.getElementById('appendFolderInput'),
  appendFilesInput: document.getElementById('appendFilesInput'),
  importBookmarksInput: document.getElementById('importBookmarksInput'),
  editBookCoverInput: document.getElementById('editBookCoverInput'),
  importBackupInput: document.getElementById('importBackupInput'),

  libraryView: document.getElementById('libraryView'),
  playerView: document.getElementById('playerView'),
  dropZone: document.getElementById('dropZone'),
  uploadFolderBtn: document.getElementById('uploadFolderBtn'),
  uploadFilesBtn: document.getElementById('uploadFilesBtn'),
  libraryToolbar: document.getElementById('libraryToolbar'),
  librarySearchInput: document.getElementById('librarySearchInput'),
  libraryFilterSelect: document.getElementById('libraryFilterSelect'),
  librarySortSelect: document.getElementById('librarySortSelect'),
  libraryStatsPill: document.getElementById('libraryStatsPill'),
  storageInfo: document.getElementById('storageInfo'),
  booksGrid: document.getElementById('booksGrid'),

  playerCoverWrap: document.getElementById('playerCoverWrap'),
  playerChapterBadge: document.getElementById('playerChapterBadge'),
  playerBookTitle: document.getElementById('playerBookTitle'),
  playerSectionName: document.getElementById('playerSectionName'),
  playerTrackTitle: document.getElementById('playerTrackTitle'),
  bookProgressFill: document.getElementById('bookProgressFill'),
  bookProgressText: document.getElementById('bookProgressText'),
  bookRemainingText: document.getElementById('bookRemainingText'),

  scrubHoverTip: document.getElementById('scrubHoverTip'),
  scrubLoopRange: document.getElementById('scrubLoopRange'),
  scrubMarkers: document.getElementById('scrubMarkers'),
  scrubRange: document.getElementById('scrubRange'),
  currentTimeLabel: document.getElementById('currentTimeLabel'),
  chapterEndCountdown: document.getElementById('chapterEndCountdown'),
  remainingTimeLabel: document.getElementById('remainingTimeLabel'),

  prevTrackBtn: document.getElementById('prevTrackBtn'),
  skipBackBtn: document.getElementById('skipBackBtn'),
  skipBackLabel: document.getElementById('skipBackLabel'),
  playPauseBtn: document.getElementById('playPauseBtn'),
  skipFwdBtn: document.getElementById('skipFwdBtn'),
  skipFwdLabel: document.getElementById('skipFwdLabel'),
  nextTrackBtn: document.getElementById('nextTrackBtn'),

  quickBookmarkBtn: document.getElementById('quickBookmarkBtn'),
  noteBookmarkBtn: document.getElementById('noteBookmarkBtn'),
  sleepTimerBtn: document.getElementById('sleepTimerBtn'),
  sleepTimerLabel: document.getElementById('sleepTimerLabel'),
  sleepTimerPopover: document.getElementById('sleepTimerPopover'),
  sleepCountdownPill: document.getElementById('sleepCountdownPill'),
  muteBtn: document.getElementById('muteBtn'),
  volumeRange: document.getElementById('volumeRange'),

  pitchToggleInput: document.getElementById('pitchToggleInput'),
  autoRewindToggleInput: document.getElementById('autoRewindToggleInput'),
  voiceBoostToggleInput: document.getElementById('voiceBoostToggleInput'),
  loopABtn: document.getElementById('loopABtn'),
  loopBBtn: document.getElementById('loopBBtn'),
  loopRangeLabel: document.getElementById('loopRangeLabel'),
  loopClearBtn: document.getElementById('loopClearBtn'),
  speedToggleBtn: document.getElementById('speedToggleBtn'),
  speedCompactReadout: document.getElementById('speedCompactReadout'),
  activeLoopPill: document.getElementById('activeLoopPill'),
  speedConsole: document.getElementById('speedConsole'),
  speedReadoutBtn: document.getElementById('speedReadoutBtn'),
  speedExactInput: document.getElementById('speedExactInput'),
  resetSpeedBtn: document.getElementById('resetSpeedBtn'),
  speedSlider: document.getElementById('speedSlider'),
  speedImpactLabel: document.getElementById('speedImpactLabel'),
  speedPresetsRow: document.getElementById('speedPresetsRow'),
  pinSpeedBtn: document.getElementById('pinSpeedBtn'),
  pinnedSpeedsList: document.getElementById('pinnedSpeedsList'),

  tabChaptersBtn: document.getElementById('tabChaptersBtn'),
  tabBookmarksBtn: document.getElementById('tabBookmarksBtn'),
  chaptersCountBadge: document.getElementById('chaptersCountBadge'),
  bookmarksCountBadge: document.getElementById('bookmarksCountBadge'),
  chaptersPanel: document.getElementById('chaptersPanel'),
  bookmarksPanel: document.getElementById('bookmarksPanel'),
  chapterSearchInput: document.getElementById('chapterSearchInput'),
  manageChaptersBtn: document.getElementById('manageChaptersBtn'),
  appendFolderBtn: document.getElementById('appendFolderBtn'),
  appendFilesBtn: document.getElementById('appendFilesBtn'),
  chaptersList: document.getElementById('chaptersList'),
  jumpToCurrentBtn: document.getElementById('jumpToCurrentBtn'),

  bookmarksToolbar: document.getElementById('bookmarksToolbar'),
  bookmarkSearchInput: document.getElementById('bookmarkSearchInput'),
  bookmarkSortSelect: document.getElementById('bookmarkSortSelect'),
  bookmarkFilterChips: document.getElementById('bookmarkFilterChips'),
  copyBookmarksMdBtn: document.getElementById('copyBookmarksMdBtn'),
  exportBookmarksMdBtn: document.getElementById('exportBookmarksMdBtn'),
  exportBookmarksJsonBtn: document.getElementById('exportBookmarksJsonBtn'),
  importBookmarksJsonBtn: document.getElementById('importBookmarksJsonBtn'),
  bookmarksList: document.getElementById('bookmarksList'),

  miniPlayer: document.getElementById('miniPlayer'),
  miniProgressFill: document.getElementById('miniProgressFill'),
  miniPlayerOpenBtn: document.getElementById('miniPlayerOpenBtn'),
  miniCover: document.getElementById('miniCover'),
  miniBookTitle: document.getElementById('miniBookTitle'),
  miniTrackTitle: document.getElementById('miniTrackTitle'),
  miniSpeedBadge: document.getElementById('miniSpeedBadge'),
  miniSkipBackBtn: document.getElementById('miniSkipBackBtn'),
  miniSkipBackLabel: document.getElementById('miniSkipBackLabel'),
  miniPlayPauseBtn: document.getElementById('miniPlayPauseBtn'),

  dragOverlay: document.getElementById('dragOverlay'),
  importModal: document.getElementById('importModal'),
  importStatusText: document.getElementById('importStatusText'),
  importProgressBar: document.getElementById('importProgressBar'),
  importFileText: document.getElementById('importFileText'),

  duplicateModal: document.getElementById('duplicateModal'),
  closeDuplicateModalBtn: document.getElementById('closeDuplicateModalBtn'),
  duplicateSummaryText: document.getElementById('duplicateSummaryText'),
  dupSkipBtn: document.getElementById('dupSkipBtn'),
  dupMergeBtn: document.getElementById('dupMergeBtn'),
  dupCopyBtn: document.getElementById('dupCopyBtn'),

  bookmarkModal: document.getElementById('bookmarkModal'),
  bookmarkModalTitle: document.getElementById('bookmarkModalTitle'),
  closeBookmarkModalBtn: document.getElementById('closeBookmarkModalBtn'),
  bookmarkForm: document.getElementById('bookmarkForm'),
  bmTrackLabel: document.getElementById('bmTrackLabel'),
  bmNudgeBackBtn: document.getElementById('bmNudgeBackBtn'),
  bmTimeReadout: document.getElementById('bmTimeReadout'),
  bmNudgeFwdBtn: document.getElementById('bmNudgeFwdBtn'),
  bmUseCurrentBtn: document.getElementById('bmUseCurrentBtn'),
  bmTitleInput: document.getElementById('bmTitleInput'),
  bmCategoryPills: document.getElementById('bmCategoryPills'),
  bmNoteInput: document.getElementById('bmNoteInput'),
  cancelBookmarkBtn: document.getElementById('cancelBookmarkBtn'),

  bookEditModal: document.getElementById('bookEditModal'),
  closeBookEditModalBtn: document.getElementById('closeBookEditModalBtn'),
  bookEditForm: document.getElementById('bookEditForm'),
  editBookCoverPreview: document.getElementById('editBookCoverPreview'),
  editBookCoverBtn: document.getElementById('editBookCoverBtn'),
  clearBookCoverBtn: document.getElementById('clearBookCoverBtn'),
  editBookTitleInput: document.getElementById('editBookTitleInput'),
  editBookAuthorInput: document.getElementById('editBookAuthorInput'),
  resetBookProgressBtn: document.getElementById('resetBookProgressBtn'),
  cancelBookEditBtn: document.getElementById('cancelBookEditBtn'),

  confirmModal: document.getElementById('confirmModal'),
  confirmModalTitle: document.getElementById('confirmModalTitle'),
  closeConfirmModalBtn: document.getElementById('closeConfirmModalBtn'),
  confirmModalMessage: document.getElementById('confirmModalMessage'),
  confirmCancelBtn: document.getElementById('confirmCancelBtn'),
  confirmOkBtn: document.getElementById('confirmOkBtn'),

  shortcutsModal: document.getElementById('shortcutsModal'),
  closeShortcutsBtn: document.getElementById('closeShortcutsBtn'),

  settingsModal: document.getElementById('settingsModal'),
  closeSettingsModalBtn: document.getElementById('closeSettingsModalBtn'),
  skipBackSelect: document.getElementById('skipBackSelect'),
  skipForwardSelect: document.getElementById('skipForwardSelect'),
  resetStatsBtn: document.getElementById('resetStatsBtn'),
  statTodayVal: document.getElementById('statTodayVal'),
  statStreakVal: document.getElementById('statStreakVal'),
  statTotalVal: document.getElementById('statTotalVal'),
  exportBackupBtn: document.getElementById('exportBackupBtn'),
  importBackupBtn: document.getElementById('importBackupBtn'),

  renameTrackModal: document.getElementById('renameTrackModal'),
  closeRenameTrackModalBtn: document.getElementById('closeRenameTrackModalBtn'),
  renameTrackForm: document.getElementById('renameTrackForm'),
  renameTrackInput: document.getElementById('renameTrackInput'),
  cancelRenameTrackBtn: document.getElementById('cancelRenameTrackBtn'),

  toastContainer: document.getElementById('toastContainer'),
};

function notify(message, options = {}) {
  showToast(els.toastContainer, message, options);
}

function applyTheme(theme) {
  state.theme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  els.themeIcon.innerHTML = state.theme === 'light' ? ICONS.moon : ICONS.sun;
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', state.theme === 'light' ? '#f5f1e8' : '#0b0d12');
  }
}

function switchView(view) {
  if (view === 'player' && !player.book) return;
  state.view = view;
  const isLibrary = view === 'library';
  if (isLibrary) {
    syncActiveBookIntoState();
    libraryView?.renderBooksGrid();
    playerView?.clearAmbientColor();
  } else if (player.book) {
    playerView?.applyAmbientColor(player.book);
  }
  els.libraryView.classList.toggle('hidden', !isLibrary);
  els.playerView.classList.toggle('hidden', isLibrary);
  els.navLibraryBtn.classList.toggle('active', isLibrary);
  els.navPlayerBtn.classList.toggle('active', !isLibrary);
  els.navPlayerBtn.disabled = !player.book;
  playerView.updateMiniPlayer();
  if (!isLibrary) {
    requestAnimationFrame(() => playerView?.updateJumpToCurrentVisibility());
  }
}

function switchPanelTab(tab, { focus = false } = {}) {
  state.activeTab = tab;
  const isChapters = tab === 'chapters';
  els.tabChaptersBtn.classList.toggle('active', isChapters);
  els.tabBookmarksBtn.classList.toggle('active', !isChapters);
  els.tabChaptersBtn.setAttribute('aria-selected', String(isChapters));
  els.tabBookmarksBtn.setAttribute('aria-selected', String(!isChapters));
  // Roving tabindex: only the selected tab is in the Tab order
  els.tabChaptersBtn.tabIndex = isChapters ? 0 : -1;
  els.tabBookmarksBtn.tabIndex = isChapters ? -1 : 0;
  els.chaptersPanel.classList.toggle('hidden', !isChapters);
  els.bookmarksPanel.classList.toggle('hidden', isChapters);
  if (focus) {
    (isChapters ? els.tabChaptersBtn : els.tabBookmarksBtn).focus();
  }
  if (isChapters) {
    playerView?.scrollActiveChapterIntoView({ force: true });
  }
}

function setSpeedConsoleOpen(open) {
  els.speedConsole.classList.toggle('hidden', !open);
  els.speedToggleBtn.setAttribute('aria-expanded', String(open));
  els.speedToggleBtn.classList.toggle('open', open);
  els.speedToggleBtn.parentElement?.classList.toggle('console-open', open);
}

function renderLibraryStatsPill() {
  if (!els.libraryStatsPill) return;
  const stats = recordListeningSeconds(state.listeningStats, 0);
  state.listeningStats = stats;
  if (stats.totalSeconds <= 0 && stats.streakDays <= 0) {
    els.libraryStatsPill.classList.add('hidden');
    return;
  }
  const todayLabel = formatDurationHuman(stats.todaySeconds);
  const streakPart = stats.streakDays > 0 ? ` · ${stats.streakDays}d streak` : '';
  els.libraryStatsPill.textContent = `Today: ${todayLabel}${streakPart}`;
  els.libraryStatsPill.classList.remove('hidden');
}

/**
 * Bookmarks store a copy of their chapter's position (trackOrder) and title
 * (trackTitle) for sorting and export. Re-sync those copies after chapters are
 * reordered, renamed or deleted so book order and exported notes stay correct.
 */
async function syncBookmarksWithTracks({ renamedTrackId = null, oldTitle = '', newTitle = '' } = {}) {
  const orderById = new Map(player.tracks.map((t, i) => [t.id, i]));
  const changed = [];
  state.activeBookBookmarks = state.activeBookBookmarks.map((bm) => {
    let next = bm;
    const order = orderById.get(bm.trackId);
    if (order !== undefined && order !== bm.trackOrder) {
      next = { ...next, trackOrder: order };
    }
    if (renamedTrackId && bm.trackId === renamedTrackId && oldTitle) {
      // trackTitle may carry an embedded-chapter suffix: "File title — Chapter"
      if (next.trackTitle === oldTitle) {
        next = { ...next, trackTitle: newTitle };
      } else if (String(next.trackTitle || '').startsWith(`${oldTitle} — `)) {
        next = { ...next, trackTitle: newTitle + next.trackTitle.slice(oldTitle.length) };
      }
    }
    if (next !== bm) changed.push(next);
    return next;
  });
  for (const bm of changed) {
    await putBookmark(bm);
  }
}

async function handleManageTrack(action, idx) {
  if (!player.book || !Array.isArray(player.tracks)) return;
  const tracks = player.tracks;
  const track = tracks[idx];
  if (!track) return;

  if (action === 'toggle-complete') {
    const nextCompleted = !Boolean(track.completed);
    const nextTime = nextCompleted ? (track.duration || track.currentTime || 0) : 0;
    track.completed = nextCompleted;
    track.currentTime = nextTime;
    if (idx === player.currentTrackIndex && !nextCompleted) {
      player.currentTime = 0;
      if (player.audio.src) {
        player.audio.currentTime = 0;
      }
    }
    await updateTrack(track.id, { currentTime: nextTime, completed: nextCompleted });
    const bp = player.getBookProgress();
    player.book.bookTime = bp.currentBookTime;
    player.book.completed = bp.allCompleted;
    await updateBook(player.book.id, {
      bookTime: bp.currentBookTime,
      completed: bp.allCompleted,
    });
    syncActiveBookIntoState();
    playerView.renderPlayerAll();
    libraryView.updateActiveBookStatus();
    notify(nextCompleted ? `Marked "${track.title}" completed` : `Reset "${track.title}" to unplayed`);
    return;
  }

  if (action === 'up' || action === 'down') {
    const swapIdx = action === 'up' ? idx - 1 : idx + 1;
    if (swapIdx < 0 || swapIdx >= tracks.length) return;
    [tracks[idx], tracks[swapIdx]] = [tracks[swapIdx], tracks[idx]];
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].order = i;
    }
    if (player.currentTrackIndex === idx) player.currentTrackIndex = swapIdx;
    else if (player.currentTrackIndex === swapIdx) player.currentTrackIndex = idx;
    await updateTracksOrder(tracks);
    await syncBookmarksWithTracks();
    await player.persistProgress(true);
    playerView.renderPlayerAll();
    return;
  }

  if (action === 'rename') {
    modals.openRenameTrackModal(track);
    return;
  }

  if (action === 'delete') {
    if (tracks.length <= 1) {
      notify('A textbook must keep at least 1 chapter. Delete the textbook from the Library instead.', { isError: true });
      return;
    }
    const trackBookmarkCount = state.activeBookBookmarks.filter((bm) => bm.trackId === track.id).length;
    const bookmarkNote = trackBookmarkCount > 0
      ? ` Its ${trackBookmarkCount} bookmark${trackBookmarkCount === 1 ? '' : 's'} will also be deleted.`
      : '';
    const confirmed = await modals.confirmAction({
      title: 'Delete Chapter?',
      message: `Remove "${track.title}" from "${player.book.title}"? This deletes its offline audio file.${bookmarkNote}`,
      confirmLabel: 'Delete Chapter',
      isDanger: true,
    });
    if (!confirmed) return;

    const wasPlaying = player.isPlaying;
    const deletedActive = idx === player.currentTrackIndex;
    const deletedBookmarkIds = new Set(await deleteTrack(track.id));
    state.activeBookBookmarks = state.activeBookBookmarks.filter((bm) => !deletedBookmarkIds.has(bm.id));
    tracks.splice(idx, 1);
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].order = i;
    }
    await updateTracksOrder(tracks);
    await syncBookmarksWithTracks();

    const totalDuration = tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
    const updatedBook = await updateBook(player.book.id, {
      trackCount: tracks.length,
      totalDuration,
    });
    if (updatedBook) {
      player.book = updatedBook;
    }

    if (deletedActive) {
      const nextIdx = Math.min(idx, tracks.length - 1);
      await player.loadTrack(nextIdx, null, wasPlaying);
    } else {
      if (idx < player.currentTrackIndex) {
        player.currentTrackIndex -= 1;
      }
      await player.persistProgress(true);
    }

    playerView.renderPlayerAll();
    await refreshLibrary();
    notify(`Deleted chapter "${track.title}"`);
  }
}

async function handleExportBackup() {
  const [books, bookmarks, settings] = await Promise.all([
    getAllBooks(),
    getAllBookmarks(),
    getAllSettings(),
  ]);
  // Book progress is computed from per-file progress, so back that up too
  const trackLists = await Promise.all(books.map((b) => getTracksForBook(b.id)));
  const tracksByBook = new Map(books.map((b, i) => [b.id, trackLists[i]]));
  const json = buildLibraryBackup({ books, bookmarks, settings, tracksByBook });
  const stamp = getLocalDateKey();
  downloadTextFile(`lectio-backup-${stamp}.json`, json, 'application/json;charset=utf-8');
  notify(`Exported backup (${books.length} books, ${bookmarks.length} bookmarks)`);
}

async function handleImportBackup(file) {
  try {
    const text = await file.text();
    const { settings, books, bookmarks } = parseLibraryBackup(text);

    // Pause first and let the resulting progress save finish, so no delayed
    // write from playback overwrites what is about to be restored.
    if (player.book) {
      player.pause();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await player.persistProgress(true);
    }

    // settings are already filtered to known keys and valid values
    for (const [key, val] of Object.entries(settings)) {
      await setSetting(key, val);
    }

    if (settings.theme) applyTheme(settings.theme);
    if (Array.isArray(settings.pinnedSpeeds) && settings.pinnedSpeeds.length > 0) {
      state.pinnedSpeeds = settings.pinnedSpeeds;
      playerView?.renderSpeedControls(player.playbackRate);
    }
    if (typeof settings.preservesPitch === 'boolean') {
      player.preservesPitch = settings.preservesPitch;
      player._applyPlaybackRateToAudio();
    }
    if (typeof settings.autoRewind === 'boolean') {
      player.autoRewind = settings.autoRewind;
    }
    if (typeof settings.voiceBoost === 'boolean') {
      player.setVoiceBoost(settings.voiceBoost);
    }
    if (settings.skipBackSeconds || settings.skipForwardSeconds) {
      // A backup may carry only one of the two; keep the current value for the other
      player.setSkipIntervals(
        settings.skipBackSeconds || player.skipBackSeconds,
        settings.skipForwardSeconds || player.skipForwardSeconds
      );
    }
    if (typeof settings.librarySort === 'string') {
      state.librarySort = settings.librarySort;
      els.librarySortSelect.value = settings.librarySort;
    }
    if (typeof settings.speedConsoleOpen === 'boolean') {
      setSpeedConsoleOpen(settings.speedConsoleOpen);
    }
    if (typeof settings.lastPlaybackRate === 'number' && !player.book) {
      player.playbackRate = clampSpeed(settings.lastPlaybackRate);
    }
    if (settings.listeningStats) {
      state.listeningStats = recordListeningSeconds(settings.listeningStats, 0);
      renderLibraryStatsPill();
    }

    const existingBooks = await getAllBooks();
    const byId = new Map(existingBooks.map((b) => [b.id, b]));
    const byTitle = new Map(existingBooks.map((b) => [String(b.title || '').trim().toLowerCase(), b]));

    let restoredBooks = 0;
    const idMap = new Map();
    const tracksByTargetBook = new Map();
    for (const b of books) {
      const match = byId.get(b.id) || byTitle.get(String(b.title || '').trim().toLowerCase());
      if (match) {
        idMap.set(b.id, match.id);
        const targetTracks = await getTracksForBook(match.id);
        tracksByTargetBook.set(match.id, targetTracks);
        if (Array.isArray(b.tracks)) {
          for (const tp of matchBackupTrackProgress(b.tracks, targetTracks)) {
            await updateTrack(tp.id, { currentTime: tp.currentTime, completed: tp.completed });
          }
        } else if (targetTracks.length > 0) {
          const safeIdx = Math.max(0, Math.min(b.currentTrackIndex || 0, targetTracks.length - 1));
          if (b.completed) {
            for (const t of targetTracks) {
              await updateTrack(t.id, { currentTime: t.duration || 0, completed: true });
            }
          } else {
            const targetTrack = targetTracks[safeIdx];
            await updateTrack(targetTrack.id, {
              currentTime: Math.max(0, Number(b.currentTime) || 0),
              completed: false,
            });
          }
        }
        await updateBook(match.id, {
          currentTrackIndex: Math.max(0, Math.min(b.currentTrackIndex || 0, Math.max(0, (match.trackCount || 1) - 1))),
          currentTime: Math.max(0, Number(b.currentTime) || 0),
          bookTime: Math.max(0, Number(b.bookTime) || 0),
          playbackRate: clampSpeed(b.playbackRate || match.playbackRate || 1),
          completed: Boolean(b.completed),
        });
        restoredBooks++;
      }
    }

    const existingBookmarks = await getAllBookmarks();
    const existingIds = new Set(existingBookmarks.map((bm) => bm.id));
    const existingKeys = new Set(
      existingBookmarks.map((bm) => `${bm.bookId}::${bm.trackOrder}::${Math.round(bm.time || 0)}::${bm.title}`)
    );

    let restoredBookmarks = 0;
    for (const bm of bookmarks) {
      const targetBookId = idMap.get(bm.bookId) || byTitle.get(String(bm.bookTitle || '').trim().toLowerCase())?.id;
      if (!targetBookId) continue;
      // An existing bookmark with the same id is already here (possibly edited
      // since the backup); never overwrite it with the older copy.
      if (bm.id && existingIds.has(bm.id)) continue;
      const dedupKey = `${targetBookId}::${bm.trackOrder ?? 0}::${Math.round(bm.time || 0)}::${bm.title}`;
      if (existingKeys.has(dedupKey)) continue;
      existingKeys.add(dedupKey);
      if (!tracksByTargetBook.has(targetBookId)) {
        tracksByTargetBook.set(targetBookId, await getTracksForBook(targetBookId));
      }
      // Re-point at the restored book's tracks (ids differ after a re-import)
      await putBookmark(remapBackupBookmark(bm, targetBookId, tracksByTargetBook.get(targetBookId)));
      restoredBookmarks++;
    }

    if (player.book) {
      const refreshedBook = await getBook(player.book.id);
      const tracks = await getTracksForBook(player.book.id);
      state.activeBookBookmarks = await getBookmarksForBook(player.book.id);
      if (refreshedBook && tracks.length > 0) {
        await player.openBook(refreshedBook, tracks, { autoplay: false });
        playerView.renderPlayerAll();
      }
    }

    await refreshLibrary();
    modals.updateSettingsStatsView(state.listeningStats);
    notify(`Restored ${restoredBooks} book progress & ${restoredBookmarks} new bookmarks`);
  } catch (err) {
    notify(`Backup restore failed: ${err?.message || 'Invalid file'}`, { isError: true });
  }
}

let modals;
let libraryView;
let playerView;

function syncActiveBookIntoState() {
  if (!player.book) return;
  const bp = player.getBookProgress();
  player.book.currentTrackIndex = player.currentTrackIndex;
  player.book.currentTime = player.currentTime;
  player.book.bookTime = bp.currentBookTime;
  player.book.completed = bp.allCompleted;
  player.book.playbackRate = player.playbackRate;

  const idx = state.books.findIndex((b) => b.id === player.book.id);
  if (idx >= 0) {
    state.books[idx] = { ...state.books[idx], ...player.book };
  }
}

async function refreshLibrary() {
  const [books, allBookmarks] = await Promise.all([getAllBooks(), getAllBookmarks()]);
  state.books = books;
  syncActiveBookIntoState();
  const counts = new Map();
  for (const bm of allBookmarks) {
    counts.set(bm.bookId, (counts.get(bm.bookId) || 0) + 1);
  }
  state.bookmarkCountsByBook = counts;
  libraryView.renderBooksGrid();
  await libraryView.refreshStorageInfo();
}

async function openBookInPlayer(bookId, autoplay = false) {
  if (player.book?.id === bookId) {
    syncActiveBookIntoState();
    els.navPlayerBtn.disabled = false;
    setSetting('lastOpenBookId', bookId).catch(() => {});

    if (autoplay && getBookStatus(player.book) === 'completed') {
      const resetTracks = await resetTracksProgress(bookId);
      const resetBook = (await updateBook(bookId, {
        currentTrackIndex: 0,
        currentTime: 0,
        bookTime: 0,
        completed: false,
      })) || {
        ...player.book,
        currentTrackIndex: 0,
        currentTime: 0,
        bookTime: 0,
        completed: false,
      };
      const freshTracks = resetTracks.length > 0
        ? resetTracks
        : player.tracks.map((t) => ({ ...t, currentTime: 0, completed: false }));
      // openBook (not loadTrack) so the finished chapter's old end position is
      // not written back over the reset
      await player.openBook(resetBook, freshTracks, { autoplay: true, trackIndex: 0, startTime: 0 });
      syncActiveBookIntoState();
    } else if (autoplay && !player.isPlaying) {
      await player.play();
    }

    switchView('player');
    playerView.renderPlayerAll();
    return;
  }

  if (player.book) {
    await player.persistProgress(true);
    syncActiveBookIntoState();
  }

  let book = (await getBook(bookId)) || state.books.find((b) => b.id === bookId);
  if (!book) return;

  let [tracks, bookmarks] = await Promise.all([
    getTracksForBook(book.id),
    getBookmarksForBook(book.id),
  ]);

  if (autoplay && getBookStatus(book) === 'completed') {
    tracks = await resetTracksProgress(book.id);
    book = (await updateBook(book.id, {
      currentTrackIndex: 0,
      currentTime: 0,
      bookTime: 0,
      completed: false,
    })) || {
      ...book,
      currentTrackIndex: 0,
      currentTime: 0,
      bookTime: 0,
      completed: false,
    };
  }

  state.activeBookBookmarks = bookmarks;
  state.chapterQuery = '';
  els.chapterSearchInput.value = '';
  els.navPlayerBtn.disabled = false;
  setSetting('lastOpenBookId', book.id).catch(() => {});

  await player.openBook(book, tracks, { autoplay });
  syncActiveBookIntoState();
  switchView('player');
  playerView.renderPlayerAll();
}

async function handleDeleteBook(book) {
  const confirmed = await modals.confirmAction({
    title: 'Delete Textbook?',
    message: `Delete "${book.title}" and all ${book.trackCount || 0} audio chapters and bookmarks from offline storage? This cannot be undone.`,
    confirmLabel: 'Delete Textbook',
    isDanger: true,
  });
  if (!confirmed) return;

  if (player.book?.id === book.id) {
    await player.unloadBook({ persist: false });
    setSetting('lastOpenBookId', null).catch(() => {});
    switchView('library');
  }

  await deleteBook(book.id);
  await refreshLibrary();
  notify(`Deleted "${book.title}"`);
}

async function handleResetBookProgress(book) {
  const confirmed = await modals.confirmAction({
    title: 'Reset Listening Progress?',
    message: `Reset playback position for "${book.title}" back to Chapter 1 (0:00)? Your bookmarks and notes will be kept.`,
    confirmLabel: 'Reset Progress',
    isDanger: true,
  });
  if (!confirmed) return;

  // Pause first and let the resulting progress save finish, so no in-flight
  // write can land after the reset and put the old position back.
  if (player.book?.id === book.id) {
    player.pause();
    await new Promise((resolve) => setTimeout(resolve, 0)); // 'pause' event fires as a task
    await player.persistProgress(true);
  }

  const resetPatch = {
    currentTrackIndex: 0,
    currentTime: 0,
    bookTime: 0,
    completed: false,
  };
  await resetTracksProgress(book.id);
  const updated = await updateBook(book.id, resetPatch);
  if (player.book?.id === book.id && updated) {
    const tracks = player.tracks.map((t) => ({ ...t, currentTime: 0, completed: false }));
    await player.openBook(updated, tracks, { autoplay: false, trackIndex: 0, startTime: 0 });
    playerView.renderPlayerAll();
  }
  await refreshLibrary();
  notify(`Reset progress for "${book.title}"`);
}

function getEffectiveBookmarkTrack(track, time = player.currentTime) {
  const embeddedCh = player.getCurrentEmbeddedChapter(time, track);
  return embeddedCh ? { ...track, title: `${track.title} — ${embeddedCh.title}` } : track;
}

function computeBookmarkBookTime(trackId, time) {
  const idx = player.tracks.findIndex((t) => t.id === trackId);
  if (idx < 0) return Math.max(0, Number(time) || 0);
  const trackDur = idx === player.currentTrackIndex
    ? (player.duration || player.tracks[idx]?.duration || 0)
    : (player.tracks[idx]?.duration || 0);
  return computeTracksBookProgress(player.tracks, idx, time, trackDur).currentBookTime;
}

async function createQuickBookmark() {
  const track = player.getCurrentTrack();
  if (!player.book || !track) return;

  const bm = createBookmarkData({
    book: player.book,
    track: getEffectiveBookmarkTrack(track, player.currentTime),
    time: player.currentTime,
    bookTime: player.getBookProgress().currentBookTime,
    speed: player.playbackRate,
    category: 'important',
  });

  await putBookmark(bm);
  state.activeBookBookmarks.push(bm);
  playerView.renderScrubMarkers();
  playerView.renderChaptersList();
  playerView.renderBookmarksPanel();
  refreshLibrary();

  notify(`Bookmarked at ${formatTime(bm.time)}`, {
    actionLabel: 'Add Note',
    onAction: () => {
      if (player.book?.id !== bm.bookId) return;
      modals.openBookmarkModal(bm);
    },
  });
}

async function handleDeleteBookmark(bm) {
  await deleteBookmark(bm.id);
  state.activeBookBookmarks = state.activeBookBookmarks.filter((item) => item.id !== bm.id);
  playerView.renderScrubMarkers();
  playerView.renderChaptersList();
  playerView.renderBookmarksPanel();
  refreshLibrary();
  notify('Bookmark deleted', {
    actionLabel: 'Undo',
    onAction: async () => {
      const tracks = await getTracksForBook(bm.bookId);
      if (!tracks.some((t) => t.id === bm.trackId)) {
        notify('Cannot restore bookmark: its chapter was deleted.', { isError: true });
        return;
      }
      await putBookmark(bm);
      if (player.book?.id === bm.bookId) {
        if (!state.activeBookBookmarks.some((item) => item.id === bm.id)) {
          state.activeBookBookmarks.push(bm);
        }
        playerView.renderScrubMarkers();
        playerView.renderChaptersList();
        playerView.renderBookmarksPanel();
      }
      await refreshLibrary();
      notify('Bookmark restored');
    },
  });
}

async function runImport(entries, targetBookId = null, bookTitleOverride = '') {
  if (!entries || entries.length === 0) return;

  let resolvedTargetBookId = targetBookId;
  // When appending to an existing book, never re-add files it already has
  let skipExistingSignatures = Boolean(targetBookId);

  if (!resolvedTargetBookId && state.books.length > 0) {
    const duplicate = await findDuplicateBook(entries, state.books, getTracksForBook, bookTitleOverride);
    if (duplicate) {
      const choice = await modals.promptDuplicateBook(duplicate);
      if (choice === 'skip') {
        notify(`Skipped duplicate "${duplicate.book.title}"`);
        return;
      }
      if (choice === 'merge') {
        resolvedTargetBookId = duplicate.book.id;
        skipExistingSignatures = true;
      }
    }
  }

  modals.openImportModal();

  try {
    const result = await importFiles({
      entries,
      targetBookId: resolvedTargetBookId,
      bookTitleOverride,
      defaultSpeed: player.playbackRate || DEFAULT_SPEED,
      skipExistingSignatures,
      onProgress: (progress) => modals.updateImportModal(progress),
    });

    if (result.importedCount === 0) {
      if (result.duplicateSkippedCount > 0) {
        notify(`All ${result.duplicateSkippedCount} matching chapters are already in "${result.book?.title}".`);
      } else {
        notify('No supported audio files found in that selection.', { isError: true });
      }
      return;
    }

    await requestPersistentStorage();
    await refreshLibrary();

    const notes = [];
    if (result.duplicateSkippedCount > 0) notes.push(`${result.duplicateSkippedCount} duplicates skipped`);
    if (result.skippedFiles.length > 0) notes.push(`${result.skippedFiles.length} non-audio skipped`);
    const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
    notify(`Imported ${result.importedCount} chapter${result.importedCount === 1 ? '' : 's'}${suffix}`);

    if (resolvedTargetBookId && player.book?.id === resolvedTargetBookId) {
      const [tracks, bookmarks] = await Promise.all([
        getTracksForBook(resolvedTargetBookId),
        getBookmarksForBook(resolvedTargetBookId),
      ]);
      player.tracks = tracks;
      const activeIdx = tracks.findIndex((t) => t.id === player._loadedTrackId);
      if (activeIdx >= 0) {
        player.currentTrackIndex = activeIdx;
      }
      player.book = result.book;
      state.activeBookBookmarks = bookmarks;
      playerView.renderPlayerAll();
    } else if (result.book) {
      await openBookInPlayer(result.book.id, false);
    }
  } catch (err) {
    notify(`Import failed: ${err?.message || 'Unknown error'}`, { isError: true });
  } finally {
    modals.closeImportModal();
  }
}

async function triggerFolderPicker(targetBookId = null) {
  try {
    const native = await pickDirectoryWithNativeAPI();
    if (native) {
      await runImport(native.entries, targetBookId, targetBookId ? '' : native.folderName);
      return;
    }
  } catch (err) {
    if (err?.name === 'AbortError') return;
  }

  const input = targetBookId ? els.appendFolderInput : els.folderInput;
  input.value = '';
  input.click();
}

function wireEvents() {
  els.filesInput.setAttribute('accept', AUDIO_ACCEPT_STRING);
  els.appendFilesInput.setAttribute('accept', AUDIO_ACCEPT_STRING);

  els.brandBtn.addEventListener('click', () => switchView('library'));
  els.navLibraryBtn.addEventListener('click', () => switchView('library'));
  els.navPlayerBtn.addEventListener('click', () => switchView('player'));

  els.themeToggleBtn.addEventListener('click', () => {
    const next = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    setSetting('theme', next).catch(() => {});
  });

  els.shortcutsBtn.addEventListener('click', () => {
    modals.closeSettingsModal();
    modals.toggleShortcutsModal();
  });

  const openSettings = () => modals.openSettingsModal({
    stats: state.listeningStats,
    skipBackSeconds: player.skipBackSeconds,
    skipForwardSeconds: player.skipForwardSeconds,
  });
  els.settingsBtn.addEventListener('click', openSettings);
  els.libraryStatsPill.addEventListener('click', openSettings);

  els.skipBackSelect.addEventListener('change', (e) => {
    player.setSkipIntervals(Number(e.target.value), player.skipForwardSeconds);
  });
  els.skipForwardSelect.addEventListener('change', (e) => {
    player.setSkipIntervals(player.skipBackSeconds, Number(e.target.value));
  });
  els.resetStatsBtn.addEventListener('click', async () => {
    state.listeningStats = recordListeningSeconds(null, 0);
    await setSetting('listeningStats', state.listeningStats);
    renderLibraryStatsPill();
    modals.updateSettingsStatsView(state.listeningStats);
    notify('Listening stats reset');
  });
  els.exportBackupBtn.addEventListener('click', () => handleExportBackup());
  els.importBackupBtn.addEventListener('click', () => {
    els.importBackupInput.value = '';
    els.importBackupInput.click();
  });
  els.importBackupInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (file) await handleImportBackup(file);
  });

  // Upload triggers
  els.uploadFolderBtn.addEventListener('click', () => triggerFolderPicker(null));
  els.uploadFilesBtn.addEventListener('click', () => {
    els.filesInput.value = '';
    els.filesInput.click();
  });
  els.appendFolderBtn.addEventListener('click', () => {
    if (player.book) triggerFolderPicker(player.book.id);
  });
  els.appendFilesBtn.addEventListener('click', () => {
    if (!player.book) return;
    els.appendFilesInput.value = '';
    els.appendFilesInput.click();
  });

  els.folderInput.addEventListener('change', (e) => {
    runImport(normalizeInputFileList(e.target.files), null);
  });
  els.filesInput.addEventListener('change', (e) => {
    runImport(normalizeInputFileList(e.target.files), null);
  });
  els.appendFolderInput.addEventListener('change', (e) => {
    if (!player.book) return;
    runImport(normalizeInputFileList(e.target.files), player.book.id);
  });
  els.appendFilesInput.addEventListener('change', (e) => {
    if (!player.book) return;
    runImport(normalizeInputFileList(e.target.files), player.book.id);
  });

  // Global & Zone Drag-and-Drop
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth++;
    els.dragOverlay.classList.remove('hidden');
    els.dropZone.classList.add('drag-active');
  });
  window.addEventListener('dragover', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  });
  window.addEventListener('dragleave', (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      els.dragOverlay.classList.add('hidden');
      els.dropZone.classList.remove('drag-active');
    }
  });
  window.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepth = 0;
    els.dragOverlay.classList.add('hidden');
    els.dropZone.classList.remove('drag-active');

    const entries = await collectFilesFromDataTransfer(e.dataTransfer);
    const appendTarget = state.view === 'player' && player.book ? player.book.id : null;
    await runImport(entries, appendTarget);
  });
  window.addEventListener('dragend', () => {
    dragDepth = 0;
    els.dragOverlay.classList.add('hidden');
    els.dropZone.classList.remove('drag-active');
  });

  // Library Search, Filter, Sort & DropZone Keyboard Activation
  els.librarySearchInput.addEventListener('input', (e) => {
    state.libraryQuery = e.target.value;
    libraryView.renderBooksGrid();
  });
  els.libraryFilterSelect.addEventListener('change', (e) => {
    state.libraryFilter = e.target.value;
    libraryView.renderBooksGrid();
  });
  els.librarySortSelect.addEventListener('change', (e) => {
    state.librarySort = e.target.value;
    setSetting('librarySort', state.librarySort).catch(() => {});
    libraryView.renderBooksGrid();
  });
  els.dropZone.addEventListener('keydown', (e) => {
    if (e.target !== els.dropZone) return;
    if (e.key === 'Enter' || e.code === 'Space') {
      e.preventDefault();
      e.stopPropagation();
      triggerFolderPicker(null);
    }
  });

  const wireEscapeClear = (inputEl, onClear) => {
    inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && inputEl.value) {
        e.preventDefault();
        e.stopPropagation();
        inputEl.value = '';
        onClear();
      }
    });
  };
  wireEscapeClear(els.librarySearchInput, () => {
    state.libraryQuery = '';
    libraryView.renderBooksGrid();
  });
  wireEscapeClear(els.chapterSearchInput, () => {
    state.chapterQuery = '';
    playerView.renderChaptersList();
  });
  wireEscapeClear(els.bookmarkSearchInput, () => {
    state.bookmarkQuery = '';
    playerView.renderBookmarksPanel();
  });

  // Transport & Mini-player navigation
  els.prevTrackBtn.addEventListener('click', () => player.prevTrack());
  els.skipBackBtn.addEventListener('click', () => player.seekBy(-(player.skipBackSeconds || 15)));
  els.playPauseBtn.addEventListener('click', () => player.togglePlay());
  els.skipFwdBtn.addEventListener('click', () => player.seekBy(player.skipForwardSeconds || 30));
  els.nextTrackBtn.addEventListener('click', () => player.nextTrack());

  els.playerChapterBadge.addEventListener('click', () => {
    switchPanelTab('chapters');
    playerView.scrollActiveChapterIntoView({ force: true });
    if (window.innerWidth <= 960) {
      els.chaptersPanel.closest('.panel-column')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  els.miniPlayerOpenBtn.addEventListener('click', () => switchView('player'));
  els.miniPlayPauseBtn.addEventListener('click', () => player.togglePlay());
  els.miniSkipBackBtn.addEventListener('click', () => player.seekBy(-(player.skipBackSeconds || 15)));
  els.miniSpeedBadge.addEventListener('click', () => {
    setSpeedConsoleOpen(true);
    setSetting('speedConsoleOpen', true).catch(() => {});
    switchView('player');
  });

  // Sleep & Volume (quick-chip popover)
  let selectedSleepOption = 'off';
  const sleepOptionLabels = {
    off: 'Sleep',
    '5': '5m',
    '15': '15m',
    '30': '30m',
    '45': '45m',
    '60': '60m',
    'end-of-chapter': 'Ch End',
  };
  const closeSleepPopover = () => {
    els.sleepTimerPopover?.classList.add('hidden');
    els.sleepTimerBtn?.setAttribute('aria-expanded', 'false');
  };
  const syncSleepChips = (optionVal = 'off') => {
    selectedSleepOption = optionVal;
    const isActive = optionVal !== 'off';
    if (els.sleepTimerLabel) {
      els.sleepTimerLabel.textContent = sleepOptionLabels[optionVal] || 'Sleep';
    }
    els.sleepTimerBtn?.classList.toggle('is-active', isActive);
    for (const chip of els.sleepTimerPopover?.querySelectorAll('[data-sleep-option]') || []) {
      const match = chip.dataset.sleepOption === optionVal;
      chip.classList.toggle('active', match);
      chip.setAttribute('aria-checked', String(match));
    }
  };
  els.sleepTimerBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const willOpen = els.sleepTimerPopover?.classList.contains('hidden');
    els.sleepTimerPopover?.classList.toggle('hidden', !willOpen);
    els.sleepTimerBtn?.setAttribute('aria-expanded', String(Boolean(willOpen)));
  });
  els.sleepTimerPopover?.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-sleep-option]');
    if (!chip) return;
    const opt = chip.dataset.sleepOption;
    syncSleepChips(opt);
    player.setSleepTimer(opt);
    closeSleepPopover();
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.sleep-popover-wrap')) {
      closeSleepPopover();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSleepPopover();
    }
  });
  els.sleepCountdownPill.addEventListener('click', () => {
    if (player.extendSleepTimer(5)) {
      notify('Sleep timer extended by 5 minutes');
    }
  });
  els.muteBtn.addEventListener('click', () => player.toggleMute());
  els.volumeRange.addEventListener('input', (e) => player.setVolume(Number(e.target.value)));

  // Granular Speed Console
  document.querySelectorAll('[data-speed-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      player.nudgeSpeed(Number(btn.getAttribute('data-speed-delta')));
    });
  });

  els.resetSpeedBtn.addEventListener('click', () => player.setSpeed(1.0));

  els.speedToggleBtn.addEventListener('click', () => {
    const open = els.speedConsole.classList.contains('hidden');
    setSpeedConsoleOpen(open);
    setSetting('speedConsoleOpen', open).catch(() => {});
  });
  els.pitchToggleInput.addEventListener('change', (e) => player.setPreservesPitch(e.target.checked));
  els.autoRewindToggleInput.addEventListener('change', (e) => player.setAutoRewind(e.target.checked));
  if (isVoiceBoostSupported()) {
    els.voiceBoostToggleInput.addEventListener('change', (e) => player.setVoiceBoost(e.target.checked));
  } else {
    // Hidden on iOS: Web Audio stops when the screen locks there
    els.voiceBoostToggleInput.closest('label')?.classList.add('hidden');
  }

  els.loopABtn.addEventListener('click', () => player.setLoopA());
  els.loopBBtn.addEventListener('click', () => player.setLoopB());
  els.loopClearBtn.addEventListener('click', () => player.clearLoop());
  els.activeLoopPill?.addEventListener('click', () => player.clearLoop());

  els.manageChaptersBtn.addEventListener('click', () => {
    state.managingChapters = !state.managingChapters;
    els.manageChaptersBtn.classList.toggle('active', state.managingChapters);
    els.manageChaptersBtn.setAttribute('aria-pressed', String(state.managingChapters));
    els.manageChaptersBtn.textContent = state.managingChapters ? 'Done' : 'Manage';
    els.appendFolderBtn.classList.toggle('hidden', !state.managingChapters);
    els.appendFilesBtn.classList.toggle('hidden', !state.managingChapters);
    playerView.renderChaptersList();
  });

  els.speedReadoutBtn.addEventListener('click', () => {
    els.speedReadoutBtn.classList.add('hidden');
    els.speedExactInput.classList.remove('hidden');
    els.speedExactInput.value = String(player.playbackRate);
    els.speedExactInput.focus();
    els.speedExactInput.select();
  });

  const commitExactSpeed = () => {
    if (els.speedExactInput.classList.contains('hidden')) return;
    const raw = els.speedExactInput.value;
    if (raw !== '') {
      player.setSpeed(raw);
    }
    els.speedExactInput.classList.add('hidden');
    els.speedReadoutBtn.classList.remove('hidden');
  };

  els.speedExactInput.addEventListener('blur', commitExactSpeed);
  els.speedExactInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitExactSpeed();
      els.speedReadoutBtn.focus();
    } else if (e.key === 'Escape') {
      els.speedExactInput.classList.add('hidden');
      els.speedReadoutBtn.classList.remove('hidden');
      els.speedReadoutBtn.focus();
    }
  });

  els.pinSpeedBtn.addEventListener('click', () => {
    const cur = clampSpeed(player.playbackRate);
    if (!state.pinnedSpeeds.some((v) => Math.abs(v - cur) < 0.001)) {
      state.pinnedSpeeds = [...state.pinnedSpeeds, cur].sort((a, b) => a - b);
      setSetting('pinnedSpeeds', state.pinnedSpeeds).catch(() => {});
      playerView.renderSpeedControls(cur);
      notify(`Pinned ${formatSpeed(cur)}`);
    }
  });

  // Panel Tabs & Filters
  els.tabChaptersBtn.addEventListener('click', () => switchPanelTab('chapters'));
  els.tabBookmarksBtn.addEventListener('click', () => switchPanelTab('bookmarks'));
  // WAI-ARIA tabs pattern: arrow keys / Home / End move between tabs
  els.tabChaptersBtn.parentElement.addEventListener('keydown', (e) => {
    const tabs = ['chapters', 'bookmarks'];
    const idx = tabs.indexOf(state.activeTab);
    let next = null;
    if (e.key === 'ArrowRight') next = tabs[(idx + 1) % tabs.length];
    else if (e.key === 'ArrowLeft') next = tabs[(idx - 1 + tabs.length) % tabs.length];
    else if (e.key === 'Home') next = tabs[0];
    else if (e.key === 'End') next = tabs[tabs.length - 1];
    if (!next) return;
    e.preventDefault();
    e.stopPropagation(); // don't also seek via the global ArrowLeft/Right shortcuts
    switchPanelTab(next, { focus: true });
  });
  els.chapterSearchInput.addEventListener('input', (e) => {
    state.chapterQuery = e.target.value;
    playerView.renderChaptersList();
  });
  els.bookmarkSearchInput.addEventListener('input', (e) => {
    state.bookmarkQuery = e.target.value;
    playerView.renderBookmarksPanel();
  });
  els.bookmarkSortSelect.addEventListener('change', (e) => {
    state.bookmarkSort = e.target.value;
    playerView.renderBookmarksPanel();
  });

  // Bookmarks Actions & Export/Import
  els.quickBookmarkBtn.addEventListener('click', () => createQuickBookmark());
  els.noteBookmarkBtn.addEventListener('click', () => modals.openBookmarkModal(null));

  els.copyBookmarksMdBtn.addEventListener('click', async () => {
    if (!player.book) return;
    if (state.activeBookBookmarks.length === 0) {
      notify('No bookmarks to copy yet');
      return;
    }
    const md = exportBookmarksToMarkdown(player.book, state.activeBookBookmarks);
    try {
      await navigator.clipboard.writeText(md);
      notify('Copied study notes as Markdown');
    } catch {
      notify('Clipboard unavailable — use Export .md instead', { isError: true });
    }
  });

  els.exportBookmarksMdBtn.addEventListener('click', () => {
    if (!player.book) return;
    const md = exportBookmarksToMarkdown(player.book, state.activeBookBookmarks);
    const safeName = (player.book.title || 'bookmarks').replace(/[^\w.-]+/g, '_');
    downloadTextFile(`${safeName}-bookmarks.md`, md, 'text/markdown;charset=utf-8');
  });
  els.exportBookmarksJsonBtn.addEventListener('click', () => {
    if (!player.book) return;
    const json = exportBookmarksToJSON(player.book, state.activeBookBookmarks);
    const safeName = (player.book.title || 'bookmarks').replace(/[^\w.-]+/g, '_');
    downloadTextFile(`${safeName}-bookmarks.json`, json, 'application/json;charset=utf-8');
  });
  els.importBookmarksJsonBtn.addEventListener('click', () => {
    if (!player.book) return;
    els.importBookmarksInput.value = '';
    els.importBookmarksInput.click();
  });
  els.importBookmarksInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file || !player.book) return;
    try {
      const text = await file.text();
      const parsed = parseImportedBookmarksJSON(text, player.book.id, player.tracks);
      // Importing the same file twice must not duplicate every bookmark
      const keyOf = (bm) => `${bm.trackId}::${Math.round(bm.time || 0)}::${bm.title}`;
      const existingKeys = new Set(state.activeBookBookmarks.map(keyOf));
      const imported = [];
      for (const bm of parsed) {
        const key = keyOf(bm);
        if (existingKeys.has(key)) continue;
        existingKeys.add(key);
        await putBookmark(bm);
        state.activeBookBookmarks.push(bm);
        imported.push(bm);
      }
      playerView.renderScrubMarkers();
      playerView.renderChaptersList();
      playerView.renderBookmarksPanel();
      refreshLibrary();
      const skipped = parsed.length - imported.length;
      const skippedNote = skipped > 0 ? ` (${skipped} already present)` : '';
      notify(`Imported ${imported.length} bookmark${imported.length === 1 ? '' : 's'}${skippedNote}`);
    } catch (err) {
      notify(`Bookmark import failed: ${err?.message || 'Invalid JSON'}`, { isError: true });
    }
  });

  // Targeted Player Event Updates
  player.addEventListener('statechange', ({ detail }) => {
    if (!player.book) {
      playerView.updateMiniPlayer();
      libraryView.updateActiveBookStatus();
      return;
    }

    const reason = detail?.reason;
    if (reason === 'metadata') {
      playerView.renderTimeAndProgress(detail);
      playerView.renderScrubMarkers();
      playerView.renderChaptersList();
      playerView.renderBookHeader();
      playerView.updateMiniPlayer();
    } else if (reason === 'loop') {
      playerView.renderLoopControls();
      playerView.renderScrubMarkers();
    } else if (reason === 'loading' || reason === 'playstate' || reason === 'volume' || reason === 'pitch' || reason === 'autorewind' || reason === 'voiceboost' || reason === 'settings' || reason === 'sleep') {
      playerView.renderTransportState();
      playerView.updateMiniPlayer();
      libraryView.updateActiveBookStatus();
    } else {
      playerView.renderPlayerAll();
      libraryView.updateActiveBookStatus();
    }
  });

  player.addEventListener('timeupdate', () => {
    if (!player.book) return;
    playerView.renderTimeAndProgress(player.getState());
    playerView.updateMiniPlayer();
  });

  player.addEventListener('chapterchange', () => {
    if (!player.book) return;
    playerView.syncActiveChapterHighlight();
    playerView.updateMiniPlayer();
  });

  player.addEventListener('speedchange', ({ detail }) => {
    playerView.renderSpeedControls(detail.playbackRate);
    playerView.renderTimeAndProgress(player.getState());
    playerView.updateMiniPlayer();
    libraryView.updateActiveBookStatus();
  });

  player.addEventListener('sleeptimer', ({ detail }) => {
    if (detail.triggered) {
      syncSleepChips('off');
      els.sleepCountdownPill.classList.add('hidden');
      notify('Sleep timer paused playback');
      return;
    }
    if (detail.mode === 'timer' && detail.remainingMs > 0) {
      syncSleepChips(selectedSleepOption === 'off' ? '15' : selectedSleepOption);
      els.sleepCountdownPill.disabled = false;
      els.sleepCountdownPill.textContent = `${formatTime(Math.ceil(detail.remainingMs / 1000))} +5`;
      els.sleepCountdownPill.classList.remove('hidden');
    } else if (detail.mode === 'end-of-chapter') {
      syncSleepChips('end-of-chapter');
      els.sleepCountdownPill.textContent = 'Ch End';
      els.sleepCountdownPill.classList.remove('hidden');
      els.sleepCountdownPill.disabled = true; // +5 min only applies to a running timer
    } else {
      syncSleepChips('off');
      els.sleepCountdownPill.classList.add('hidden');
    }
  });

  player.addEventListener('error', ({ detail }) => {
    notify(detail.message || 'Playback error', { isError: true });
  });

  // Database lifecycle notifications
  window.addEventListener('lectio:db-blocked', () => {
    notify('Database upgrade blocked by another open tab. Please close other tabs.', { isError: true });
  });
  window.addEventListener('lectio:db-versionchange', () => {
    notify('Database updated in another tab. Reload to sync.', {
      actionLabel: 'Reload',
      onAction: () => window.location.reload(),
    });
  });

  // PWA Install Prompt & Service Worker
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    els.installAppBtn.classList.remove('hidden');
  });

  els.installAppBtn.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    els.installAppBtn.classList.add('hidden');
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
    });
  }
}

async function init() {
  modals = initModals({
    els,
    player,
    onSaveBookmark: async ({ editingBookmark, time, title, note, category }) => {
      const track = player.getCurrentTrack();
      if (!player.book || !track) return;

      if (editingBookmark) {
        const bmTrack = player.tracks.find((t) => t.id === editingBookmark.trackId);
        const trackTitle = bmTrack && player.getEmbeddedChapters(bmTrack).length > 0
          ? getEffectiveBookmarkTrack(bmTrack, time).title
          : editingBookmark.trackTitle;
        const updated = {
          ...editingBookmark,
          trackTitle,
          time,
          bookTime: computeBookmarkBookTime(editingBookmark.trackId, time),
          title: title.trim() || `${trackTitle} · ${formatTime(time)}`,
          note: note.trim(),
          category,
          updatedAt: Date.now(),
        };
        await putBookmark(updated);
        const idx = state.activeBookBookmarks.findIndex((b) => b.id === updated.id);
        if (idx >= 0) state.activeBookBookmarks[idx] = updated;
        notify('Bookmark updated');
      } else {
        const effectiveTrack = getEffectiveBookmarkTrack(track, time);
        const created = createBookmarkData({
          book: player.book,
          track: effectiveTrack,
          time,
          bookTime: computeBookmarkBookTime(track.id, time),
          speed: player.playbackRate,
          title,
          note,
          category,
        });
        await putBookmark(created);
        state.activeBookBookmarks.push(created);
        notify(`Saved bookmark at ${formatTime(created.time)}`);
      }

      playerView.renderScrubMarkers();
      playerView.renderChaptersList();
      playerView.renderBookmarksPanel();
      refreshLibrary();
    },
    onSaveBookEdit: async (bookId, patch) => {
      const updated = await updateBook(bookId, patch);
      if (player.book?.id === bookId && updated) {
        player.book = updated;
        playerView.renderPlayerAll();
      }
      await refreshLibrary();
      notify('Textbook details updated');
    },
    onResetBookProgress: handleResetBookProgress,
    onRenameTrack: async (track, title) => {
      const oldTitle = track.title;
      await updateTrack(track.id, { title });
      const target = player.tracks.find((t) => t.id === track.id);
      if (target) target.title = title;
      await syncBookmarksWithTracks({ renamedTrackId: track.id, oldTitle, newTitle: title });
      playerView.renderPlayerAll();
      notify('Chapter renamed');
    },
  });

  libraryView = createLibraryView({
    els,
    state,
    player,
    onOpenBook: openBookInPlayer,
    onEditBook: (book) => modals.openBookEditModal(book),
    onDeleteBook: handleDeleteBook,
  });

  playerView = createPlayerView({
    els,
    state,
    player,
    onEditBookmark: (bm) => modals.openBookmarkModal(bm),
    onDeleteBookmark: handleDeleteBookmark,
    onQuickBookmark: createQuickBookmark,
    onManageTrack: handleManageTrack,
  });

  initShortcuts({
    player,
    onQuickBookmark: createQuickBookmark,
    onNoteBookmark: () => modals.openBookmarkModal(null),
    onToggleShortcuts: () => modals.toggleShortcutsModal(),
    onCycleLoop: () => {
      const action = player.cycleLoop();
      if (action === 'set-a') notify(`Loop start A set at ${formatTime(player.loopA)}`);
      else if (action === 'set-b') notify(`Looping ${formatTime(player.loopA)} → ${formatTime(player.loopB)}`);
      else notify('A–B loop cleared');
    },
  });

  wireEvents();

  let lastStatsTickAt = null;
  function flushListeningStats() {
    if (lastStatsTickAt === null) return;
    const now = Date.now();
    const elapsed = Math.floor((now - lastStatsTickAt) / 1000);
    if (elapsed < 1) return;
    lastStatsTickAt += elapsed * 1000;
    const delta = Math.min(elapsed, 180);
    state.listeningStats = recordListeningSeconds(state.listeningStats, delta);
    setSetting('listeningStats', state.listeningStats).catch(() => {});
    renderLibraryStatsPill();
    if (els.settingsModal.open) {
      modals.updateSettingsStatsView(state.listeningStats);
    }
  }

  player.addEventListener('statechange', () => {
    if (player.isPlaying) {
      if (lastStatsTickAt === null) lastStatsTickAt = Date.now();
    } else {
      flushListeningStats();
      lastStatsTickAt = null;
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (player.isPlaying) flushListeningStats();
  });

  setInterval(() => {
    if (!player.isPlaying) {
      lastStatsTickAt = null;
      return;
    }
    if (lastStatsTickAt === null) {
      lastStatsTickAt = Date.now();
      return;
    }
    flushListeningStats();
  }, 5000);

  els.retryInitBtn.addEventListener('click', () => {
    window.location.reload();
  });

  try {
    const settings = await getAllSettings();
    applyTheme(settings.theme || 'dark');
    if (Array.isArray(settings.pinnedSpeeds) && settings.pinnedSpeeds.length > 0) {
      state.pinnedSpeeds = settings.pinnedSpeeds;
    }
    if (typeof settings.preservesPitch === 'boolean') {
      player.preservesPitch = settings.preservesPitch;
    }
    if (typeof settings.autoRewind === 'boolean') {
      player.autoRewind = settings.autoRewind;
    }
    if (typeof settings.voiceBoost === 'boolean') {
      player.voiceBoost = settings.voiceBoost && isVoiceBoostSupported();
    }
    if (settings.skipBackSeconds || settings.skipForwardSeconds) {
      player.setSkipIntervals(settings.skipBackSeconds || 15, settings.skipForwardSeconds || 30);
    }
    if (settings.listeningStats) {
      state.listeningStats = recordListeningSeconds(settings.listeningStats, 0);
    }
    renderLibraryStatsPill();
    if (typeof settings.librarySort === 'string') {
      state.librarySort = settings.librarySort;
      els.librarySortSelect.value = settings.librarySort;
    }
    setSpeedConsoleOpen(settings.speedConsoleOpen === true);
    if (typeof settings.lastPlaybackRate === 'number') {
      player.playbackRate = clampSpeed(settings.lastPlaybackRate);
    }
    await refreshLibrary();

    // Restore last open book into the Mini-Player without auto-playing
    if (state.books.length > 0) {
      const resumeBook =
        (settings.lastOpenBookId && state.books.find((b) => b.id === settings.lastOpenBookId)) ||
        state.books.find((b) => (b.bookTime || 0) > 5 || (b.currentTrackIndex || 0) > 0 || (b.currentTime || 0) > 5);
      if (resumeBook) {
        const [tracks, bookmarks] = await Promise.all([
          getTracksForBook(resumeBook.id),
          getBookmarksForBook(resumeBook.id),
        ]);
        if (tracks.length > 0) {
          state.activeBookBookmarks = bookmarks;
          els.navPlayerBtn.disabled = false;
          await player.openBook(resumeBook, tracks, { autoplay: false });
          playerView.renderPlayerAll();
          libraryView.updateActiveBookStatus();
        }
      }
    }

    els.fatalErrorBanner.classList.add('hidden');
  } catch (err) {
    els.fatalErrorText.textContent = `Offline library unavailable: ${err?.message || 'IndexedDB could not be opened.'}`;
    els.fatalErrorBanner.classList.remove('hidden');
  }
}

init();

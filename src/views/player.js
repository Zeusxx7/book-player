import {
  calcSpeedAdjustedTime,
  clampSpeed,
  formatDurationHuman,
  formatSpeed,
  formatTime,
  getTrackProgress,
  sliderPosToSpeed,
  speedToSliderPos,
} from '../formats.js';
import {
  BOOKMARK_CATEGORIES,
  filterBookmarks,
  sortBookmarks,
} from '../bookmarks.js';
import { bookCoverMarkup, EQ_BARS_MARKUP, escapeHtml, extractBookAmbientColor, ICONS } from '../ui-utils.js';

const PRESET_SPEEDS = [0.75, 1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0];

function formatTrackProgressBadge(progress) {
  if (progress.completed) {
    return { text: 'Done', isDone: true, show: true };
  }
  if (progress.listened >= 1) {
    const text = progress.duration > 0
      ? `${progress.percent}% · ${formatTime(progress.listened)}`
      : formatTime(progress.listened);
    return { text, isDone: false, show: true };
  }
  return { text: '', isDone: false, show: false };
}

function setRangeProgress(inputEl, value, min, max) {
  if (!inputEl) return;
  const span = max - min;
  const pct = span > 0 ? Math.max(0, Math.min(100, ((value - min) / span) * 100)) : 0;
  inputEl.style.setProperty('--range-progress', `${pct}%`);
}

export function createPlayerView({
  els,
  state,
  player,
  onEditBookmark,
  onDeleteBookmark,
  onQuickBookmark,
  onManageTrack,
}) {
  let lastPlayerCoverKey = '';
  let lastMiniCoverKey = '';
  let lastAmbientKey = '';
  let isScrubbing = false;
  let lastScrolledChapterKey = '';
  const collapsedSections = new Set();

  function sectionKey(sectionName) {
    return `${player.book?.id || ''}:${sectionName}`;
  }

  function updateJumpToCurrentVisibility() {
    if (!els.jumpToCurrentBtn) return;
    const list = els.chaptersList;
    if (!player.book || list.offsetParent === null) {
      els.jumpToCurrentBtn.classList.add('hidden');
      return;
    }
    const activeTrack = player.getCurrentTrack();
    if (activeTrack?.section && collapsedSections.has(sectionKey(activeTrack.section))) {
      els.jumpToCurrentBtn.classList.remove('hidden');
      return;
    }
    const active = list.querySelector('.subchapter-row.active') || list.querySelector('.chapter-row.active');
    if (!active) {
      els.jumpToCurrentBtn.classList.add('hidden');
      return;
    }
    const listRect = list.getBoundingClientRect();
    const rowRect = active.getBoundingClientRect();
    const outOfView = rowRect.top < listRect.top - 4 || rowRect.bottom > listRect.bottom + 4;
    els.jumpToCurrentBtn.classList.toggle('hidden', !outOfView);
  }

  // Render static preset speed buttons once
  els.speedPresetsRow.innerHTML = '';
  for (const preset of PRESET_SPEEDS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset-pill';
    btn.dataset.speedPreset = String(preset);
    btn.textContent = formatSpeed(preset);
    els.speedPresetsRow.appendChild(btn);
  }

  // Delegated handlers
  els.speedPresetsRow.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-speed-preset]');
    if (!btn) return;
    player.setSpeed(Number(btn.dataset.speedPreset));
  });

  els.pinnedSpeedsList.addEventListener('click', (e) => {
    const applyBtn = e.target.closest('[data-apply-pin]');
    if (applyBtn) {
      player.setSpeed(Number(applyBtn.dataset.applyPin));
      return;
    }
    const delBtn = e.target.closest('[data-del-pin]');
    if (delBtn) {
      const target = Number(delBtn.dataset.delPin);
      state.pinnedSpeeds = state.pinnedSpeeds.filter((v) => Math.abs(v - target) >= 0.001);
      if (typeof state.onPinnedSpeedsChange === 'function') {
        state.onPinnedSpeedsChange(state.pinnedSpeeds);
      }
      renderSpeedControls(player.playbackRate);
    }
  });

  els.scrubMarkers.addEventListener('click', (e) => {
    const marker = e.target.closest('[data-seek-time]');
    if (!marker) return;
    e.stopPropagation();
    player.seekTo(Number(marker.dataset.seekTime), { persist: true });
  });

  // Scrubber hover preview tooltip
  els.scrubRange.addEventListener('pointermove', (e) => {
    const dur = player.duration || 0;
    if (dur <= 0 || !els.scrubHoverTip) return;
    const rect = els.scrubRange.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const hoverSec = ratio * dur;
    const ch = player.getCurrentEmbeddedChapter(hoverSec);
    els.scrubHoverTip.textContent = ch ? `${formatTime(hoverSec)} · ${ch.title}` : formatTime(hoverSec);
    els.scrubHoverTip.style.left = `${Math.max(8, Math.min(92, ratio * 100))}%`;
    els.scrubHoverTip.classList.remove('hidden');
  });

  els.scrubRange.addEventListener('pointerleave', () => {
    els.scrubHoverTip?.classList.add('hidden');
  });

  els.chaptersList.addEventListener('scroll', () => {
    updateJumpToCurrentVisibility();
  }, { passive: true });

  els.jumpToCurrentBtn?.addEventListener('click', () => {
    const activeTrack = player.getCurrentTrack();
    if (activeTrack?.section && collapsedSections.delete(sectionKey(activeTrack.section))) {
      renderChaptersList();
    }
    scrollActiveChapterIntoView({ force: true });
    updateJumpToCurrentVisibility();
  });

  els.chaptersList.addEventListener('click', (e) => {
    const sectionBtn = e.target.closest('[data-toggle-section]');
    if (sectionBtn) {
      const key = sectionKey(sectionBtn.dataset.toggleSection);
      if (collapsedSections.has(key)) collapsedSections.delete(key);
      else collapsedSections.add(key);
      renderChaptersList();
      return;
    }

    const manageBtn = e.target.closest('[data-track-action]');
    if (manageBtn) {
      const idx = Number(manageBtn.dataset.trackIdx);
      const action = manageBtn.dataset.trackAction;
      onManageTrack?.(action, idx);
      return;
    }

    const subBtn = e.target.closest('[data-subchapter-time]');
    if (subBtn) {
      const trackIdx = Number(subBtn.dataset.trackIdx);
      const startTime = Number(subBtn.dataset.subchapterTime);
      player.jumpToPosition(trackIdx, startTime, true);
      return;
    }

    const row = e.target.closest('[data-track-idx]');
    if (!row) return;
    const trackIdx = Number(row.dataset.trackIdx);
    player.loadTrack(trackIdx, null, true);
  });

  const wireListArrowNav = (listEl, selector) => {
    listEl.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const items = Array.from(listEl.querySelectorAll(selector));
      const idx = items.indexOf(document.activeElement);
      if (idx === -1) return;
      e.preventDefault();
      const nextIdx = e.key === 'ArrowDown'
        ? Math.min(items.length - 1, idx + 1)
        : Math.max(0, idx - 1);
      items[nextIdx]?.focus();
    });
  };
  wireListArrowNav(els.chaptersList, '.chapter-row, .subchapter-row');
  wireListArrowNav(els.bookmarksList, '.bookmark-jump-btn');

  els.bookmarkFilterChips.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter-category]');
    if (!chip) return;
    state.bookmarkCategory = chip.dataset.filterCategory;
    renderBookmarksPanel();
  });

  els.bookmarksList.addEventListener('click', (e) => {
    const jumpBtn = e.target.closest('[data-jump-bm]');
    if (jumpBtn) {
      const bm = state.activeBookBookmarks.find((b) => b.id === jumpBtn.dataset.jumpBm);
      if (!bm) return;
      const idx = player.tracks.findIndex((t) => t.id === bm.trackId);
      const safeIdx = idx >= 0 ? idx : Math.max(0, Math.min(bm.trackOrder || 0, player.tracks.length - 1));
      player.jumpToPosition(safeIdx, bm.time, true);
      return;
    }

    const actionBtn = e.target.closest('[data-bm-action]');
    if (!actionBtn) return;
    const card = actionBtn.closest('[data-bm-id]');
    const bm = state.activeBookBookmarks.find((b) => b.id === card?.dataset.bmId);
    if (!bm) return;

    if (actionBtn.dataset.bmAction === 'edit') onEditBookmark(bm);
    else if (actionBtn.dataset.bmAction === 'delete') onDeleteBookmark(bm);
  });

  // Scrubber & Speed slider: update smoothly on input, persist to DB on change
  els.scrubRange.addEventListener('pointerdown', () => {
    isScrubbing = true;
  });
  els.scrubRange.addEventListener('input', (e) => {
    isScrubbing = true;
    const val = Number(e.target.value);
    setRangeProgress(els.scrubRange, val, 0, Number(els.scrubRange.max) || 100);
    player.seekTo(val, { persist: false });
  });
  els.scrubRange.addEventListener('change', () => {
    isScrubbing = false;
    player.persistProgress(true);
  });
  window.addEventListener('pointerup', () => {
    isScrubbing = false;
  });

  els.speedSlider.addEventListener('input', (e) => {
    player.setSpeed(sliderPosToSpeed(Number(e.target.value)), { persist: false });
  });
  els.speedSlider.addEventListener('change', () => {
    player.persistSpeed();
  });

  function applyAmbientColor(book) {
    if (!book || typeof document === 'undefined') return;
    const key = `${book.id}:${book.coverDataUrl ? book.coverDataUrl.length : book.title}`;
    if (key === lastAmbientKey) return;
    lastAmbientKey = key;
    extractBookAmbientColor(book).then((color) => {
      if (color && lastAmbientKey === key && player.book?.id === book.id && state.view === 'player') {
        document.documentElement.style.setProperty('--book-ambient', color);
      }
    });
  }

  function clearAmbientColor() {
    lastAmbientKey = '';
    if (typeof document !== 'undefined') {
      document.documentElement.style.removeProperty('--book-ambient');
    }
  }

  function renderBookHeader() {
    const s = player.getState();
    if (!s.book) return;

    const coverKey = `${s.book.id}:${s.book.coverDataUrl || ''}`;
    if (coverKey !== lastPlayerCoverKey) {
      lastPlayerCoverKey = coverKey;
      els.playerCoverWrap.innerHTML = bookCoverMarkup(s.book);
    }
    if (state.view === 'player') {
      applyAmbientColor(s.book);
    }

    els.playerBookTitle.textContent = s.book.title;
    const embeddedCh = s.currentEmbeddedChapter;
    const trackTitleText = embeddedCh
      ? `${s.currentTrack?.title || ''} — ${embeddedCh.title}`
      : (s.currentTrack?.title || 'No chapter loaded');
    els.playerTrackTitle.textContent = trackTitleText;
    els.playerTrackTitle.title = trackTitleText;

    const chapters = player.getEmbeddedChapters();
    if (chapters.length > 0 && embeddedCh) {
      els.playerChapterBadge.textContent = `File ${s.currentTrackIndex + 1}/${s.tracks.length} · Ch ${embeddedCh.index + 1}/${chapters.length}`;
    } else {
      els.playerChapterBadge.textContent = `Chapter ${s.currentTrackIndex + 1} / ${s.tracks.length}`;
    }

    if (s.currentTrack?.section) {
      els.playerSectionName.textContent = s.currentTrack.section;
      els.playerSectionName.classList.remove('hidden');
    } else {
      els.playerSectionName.classList.add('hidden');
    }
  }

  function renderTransportState() {
    const s = player.getState();
    els.playPauseBtn.innerHTML = s.isPlaying ? ICONS.pause : ICONS.play;
    els.playPauseBtn.classList.toggle('is-playing', s.isPlaying);
    els.playPauseBtn.classList.toggle('is-loading', Boolean(s.isLoading));
    els.playPauseBtn.setAttribute('aria-busy', String(Boolean(s.isLoading)));
    els.playPauseBtn.setAttribute('aria-label', s.isLoading ? 'Loading chapter' : s.isPlaying ? 'Pause' : 'Play');
    els.playPauseBtn.title = s.isPlaying ? 'Pause (Space)' : 'Play (Space)';

    const isMuted = s.muted || s.volume === 0;
    els.muteBtn.innerHTML = isMuted ? ICONS.volumeMute : ICONS.volume;
    els.muteBtn.setAttribute('aria-label', isMuted ? 'Unmute' : 'Mute');
    els.muteBtn.title = isMuted ? 'Unmute (M)' : 'Mute (M)';

    els.volumeRange.value = String(s.volume);
    setRangeProgress(els.volumeRange, s.muted ? 0 : s.volume, 0, 1);
    els.pitchToggleInput.checked = s.preservesPitch;
    if (els.autoRewindToggleInput) {
      els.autoRewindToggleInput.checked = s.autoRewind !== false;
    }
    if (els.voiceBoostToggleInput) {
      els.voiceBoostToggleInput.checked = Boolean(s.voiceBoost);
    }

    const backSec = s.skipBackSeconds || 15;
    const fwdSec = s.skipForwardSeconds || 30;
    if (els.skipBackLabel) els.skipBackLabel.textContent = String(backSec);
    if (els.skipFwdLabel) els.skipFwdLabel.textContent = String(fwdSec);
    if (els.miniSkipBackLabel) els.miniSkipBackLabel.textContent = String(backSec);
    els.skipBackBtn.title = `Back ${backSec}s (←)`;
    els.skipBackBtn.setAttribute('aria-label', `Skip back ${backSec} seconds`);
    els.skipFwdBtn.title = `Forward ${fwdSec}s (→)`;
    els.skipFwdBtn.setAttribute('aria-label', `Skip forward ${fwdSec} seconds`);
    if (els.miniSkipBackBtn) {
      els.miniSkipBackBtn.title = `Back ${backSec}s`;
      els.miniSkipBackBtn.setAttribute('aria-label', `Skip back ${backSec} seconds`);
    }

    for (const row of els.chaptersList.querySelectorAll('.chapter-row')) {
      const idx = Number(row.dataset.trackIdx);
      const track = s.tracks[idx];
      const isActive = idx === s.currentTrackIndex;
      const progress = getTrackProgress(
        track,
        isActive ? { currentTime: s.currentTime, duration: s.duration } : null
      );
      const isCompleted = progress.completed;
      row.classList.toggle('active', isActive);
      row.classList.toggle('completed', isCompleted);
      const numEl = row.querySelector('.chapter-num');
      if (numEl) {
        numEl.innerHTML = isActive && s.isPlaying
          ? EQ_BARS_MARKUP
          : isCompleted
            ? ICONS.check
            : String(idx + 1);
      }
      const badgeEl = row.querySelector('[data-role="track-progress"]');
      if (badgeEl) {
        const badge = formatTrackProgressBadge(progress);
        badgeEl.textContent = badge.text;
        badgeEl.classList.toggle('is-done', badge.isDone);
        badgeEl.classList.toggle('hidden', !badge.show);
        const subEl = row.querySelector('.chapter-sub');
        if (subEl) {
          const hasOtherMeta = subEl.querySelectorAll('span:not([data-role="track-progress"])').length > 0;
          subEl.classList.toggle('hidden', !badge.show && !hasOtherMeta);
        }
      }
      const fillEl = row.querySelector('[data-role="track-bar-fill"]');
      if (fillEl) {
        fillEl.style.width = `${progress.percent}%`;
      }
    }
  }

  function syncActiveChapterHighlight() {
    const s = player.getState();
    if (!s.book) return;
    renderBookHeader();

    const activeChIdx = s.currentEmbeddedChapter ? s.currentEmbeddedChapter.index : -1;
    for (const sub of els.chaptersList.querySelectorAll('.subchapter-row')) {
      const tIdx = Number(sub.dataset.trackIdx);
      const cIdx = Number(sub.dataset.subchapterIdx);
      sub.classList.toggle('active', tIdx === s.currentTrackIndex && cIdx === activeChIdx);
    }
    scrollActiveChapterIntoView();
  }

  /**
   * Keep the playing chapter visible in the list. Only scrolls when the active
   * chapter changes (or when forced, e.g. on switching to the Chapters tab), so a
   * re-render never yanks the list away from where the user scrolled.
   */
  function scrollActiveChapterIntoView({ force = false } = {}) {
    const list = els.chaptersList;
    if (list.offsetParent === null) return; // tab hidden; retry when shown

    const active = list.querySelector('.subchapter-row.active') || list.querySelector('.chapter-row.active');
    if (!active) return;
    const key = `${player.book?.id}:${active.dataset.trackIdx}:${active.dataset.subchapterIdx ?? ''}`;
    if (!force && key === lastScrolledChapterKey) return;
    lastScrolledChapterKey = key;

    const listRect = list.getBoundingClientRect();
    const rowRect = active.getBoundingClientRect();
    const outOfView = rowRect.top < listRect.top || rowRect.bottom > listRect.bottom;
    if (outOfView) {
      // Scroll only the list (not the page), centring the active row
      const offset = rowRect.top - listRect.top - (listRect.height - rowRect.height) / 2;
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      list.scrollTo({ top: list.scrollTop + offset, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    updateJumpToCurrentVisibility();
  }

  function renderTimeAndProgress(s) {
    const dur = s.duration || 0;
    const cur = s.currentTime || 0;
    const rate = clampSpeed(s.playbackRate);

    if (!isScrubbing) {
      const maxVal = dur > 0 ? dur : 100;
      const curVal = dur > 0 ? Math.min(cur, dur) : 0;
      els.scrubRange.max = String(maxVal);
      els.scrubRange.value = String(curVal);
      setRangeProgress(els.scrubRange, curVal, 0, maxVal);
    }

    els.scrubRange.setAttribute('aria-valuetext', `${formatTime(cur)} of ${formatTime(dur)}`);
    els.currentTimeLabel.textContent = formatTime(cur);
    const rawRemaining = Math.max(0, dur - cur);
    // Show the real listening time left at the current speed; raw audio time goes in the tooltip
    const isAdjusted = Math.abs(rate - 1.0) > 0.004 && rawRemaining > 0;
    const shownRemaining = isAdjusted ? calcSpeedAdjustedTime(rawRemaining, rate) : rawRemaining;
    els.remainingTimeLabel.textContent = `−${formatTime(shownRemaining)}`;
    els.remainingTimeLabel.classList.toggle('is-adjusted', isAdjusted);
    els.remainingTimeLabel.title = isAdjusted
      ? `${formatTime(shownRemaining)} left at ${formatSpeed(rate)} (${formatTime(rawRemaining)} of audio)`
      : `${formatTime(rawRemaining)} left`;

    const chapterPct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
    els.playerView.style.setProperty('--track-progress', `${chapterPct}%`);

    const bp = s.bookProgress;
    const pct = Math.round(bp.percent || 0);
    els.bookProgressFill.style.width = `${bp.percent || 0}%`;
    els.bookProgressText.textContent = bp.totalTracks > 1 && bp.completedCount > 0
      ? `${pct}% complete · ${bp.completedCount}/${bp.totalTracks} done`
      : `${pct}% complete`;

    const activeRow = els.chaptersList.querySelector(`.chapter-row[data-track-idx="${s.currentTrackIndex}"]`);
    if (activeRow) {
      const trackProgress = getTrackProgress(s.currentTrack, { currentTime: cur, duration: dur });
      const badgeEl = activeRow.querySelector('[data-role="track-progress"]');
      if (badgeEl) {
        const badge = formatTrackProgressBadge(trackProgress);
        badgeEl.textContent = badge.text;
        badgeEl.classList.toggle('is-done', badge.isDone);
        badgeEl.classList.toggle('hidden', !badge.show);
        const subEl = activeRow.querySelector('.chapter-sub');
        if (subEl) {
          const hasOtherMeta = subEl.querySelectorAll('span:not([data-role="track-progress"])').length > 0;
          subEl.classList.toggle('hidden', !badge.show && !hasOtherMeta);
        }
      }
      const fillEl = activeRow.querySelector('[data-role="track-bar-fill"]');
      if (fillEl) {
        fillEl.style.width = `${trackProgress.percent}%`;
      }
    }

    const bookRemAdj = calcSpeedAdjustedTime(bp.remainingBookTime, rate);
    if (Math.abs(rate - 1.0) > 0.004 && bp.remainingBookTime > 0) {
      els.bookRemainingText.textContent = `${formatDurationHuman(bookRemAdj)} left at ${formatSpeed(rate)}`;
    } else {
      els.bookRemainingText.textContent = `${formatDurationHuman(bp.remainingBookTime)} left`;
    }

    if (els.chapterEndCountdown) {
      const ch = s.currentEmbeddedChapter;
      if (ch && ch.endTime !== null && ch.endTime > cur) {
        const chRem = calcSpeedAdjustedTime(Math.max(0, ch.endTime - cur), rate);
        els.chapterEndCountdown.textContent = `Ch ends in ${formatDurationHuman(chRem)}`;
        els.chapterEndCountdown.classList.remove('hidden');
      } else {
        els.chapterEndCountdown.classList.add('hidden');
      }
    }

    updateSpeedImpactLabel(rate, rawRemaining);
  }

  function updateSpeedImpactLabel(rate, rawRemaining = Math.max(0, (player.duration || 0) - (player.currentTime || 0))) {
    if (!els.speedImpactLabel) return;
    if (Math.abs(rate - 1.0) < 0.005 || rawRemaining <= 1) {
      els.speedImpactLabel.classList.add('hidden');
      return;
    }
    const adj = calcSpeedAdjustedTime(rawRemaining, rate);
    els.speedImpactLabel.textContent = `${formatDurationHuman(rawRemaining)} → ${formatDurationHuman(adj)} left`;
    els.speedImpactLabel.classList.remove('hidden');
  }

  function renderLoopControls() {
    const hasA = player.loopA !== null;
    const hasB = player.loopB !== null;

    if (els.activeLoopPill) {
      if (hasA && hasB) {
        els.activeLoopPill.textContent = `Loop ${formatTime(player.loopA)}→${formatTime(player.loopB)} ×`;
        els.activeLoopPill.classList.remove('hidden');
      } else if (hasA) {
        els.activeLoopPill.textContent = `Loop A ${formatTime(player.loopA)}… ×`;
        els.activeLoopPill.classList.remove('hidden');
      } else {
        els.activeLoopPill.classList.add('hidden');
      }
    }

    if (!els.loopABtn || !els.loopBBtn || !els.loopRangeLabel || !els.loopClearBtn) return;
    els.loopABtn.classList.toggle('active', hasA);
    els.loopBBtn.classList.toggle('active', hasB);
    els.loopClearBtn.classList.toggle('hidden', !hasA && !hasB);

    if (hasA && hasB) {
      els.loopRangeLabel.textContent = `Loop ${formatTime(player.loopA)} → ${formatTime(player.loopB)}`;
      els.loopRangeLabel.classList.add('is-active');
    } else if (hasA) {
      els.loopRangeLabel.textContent = `Loop A ${formatTime(player.loopA)} → …`;
      els.loopRangeLabel.classList.add('is-active');
    } else {
      els.loopRangeLabel.textContent = 'A–B Loop Off';
      els.loopRangeLabel.classList.remove('is-active');
    }
  }

  function renderSpeedControls(rate) {
    const formatted = formatSpeed(rate);
    const sliderPos = speedToSliderPos(rate);
    els.speedReadoutBtn.textContent = formatted;
    els.speedSlider.value = String(sliderPos);
    els.speedSlider.setAttribute('aria-valuetext', formatted);
    setRangeProgress(els.speedSlider, sliderPos, 0, 100);
    els.pinSpeedBtn.textContent = `+ Pin ${formatted}`;
    els.miniSpeedBadge.textContent = formatted;
    els.speedCompactReadout.textContent = formatted;
    updateSpeedImpactLabel(clampSpeed(rate));

    for (const btn of els.speedPresetsRow.querySelectorAll('[data-speed-preset]')) {
      const preset = Number(btn.dataset.speedPreset);
      btn.classList.toggle('active', Math.abs(rate - preset) < 0.001);
    }

    els.pinnedSpeedsList.innerHTML = '';
    for (const pinned of state.pinnedSpeeds) {
      const chip = document.createElement('span');
      chip.className = 'pinned-chip';

      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'pinned-chip-btn';
      applyBtn.dataset.applyPin = String(pinned);
      applyBtn.textContent = formatSpeed(pinned);
      if (Math.abs(rate - pinned) < 0.001) {
        applyBtn.style.color = 'var(--accent)';
      }

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'pinned-chip-del';
      delBtn.dataset.delPin = String(pinned);
      delBtn.title = 'Remove pinned speed';
      delBtn.textContent = '×';

      chip.appendChild(applyBtn);
      chip.appendChild(delBtn);
      els.pinnedSpeedsList.appendChild(chip);
    }
  }

  function renderScrubMarkers() {
    els.scrubMarkers.innerHTML = '';
    const track = player.getCurrentTrack();
    const dur = player.duration || track?.duration || 0;

    if (els.scrubLoopRange) {
      if (player.loopA !== null && player.loopB !== null && dur > 0) {
        const leftPct = Math.max(0, Math.min(100, (player.loopA / dur) * 100));
        const rightPct = Math.max(leftPct, Math.min(100, (player.loopB / dur) * 100));
        els.scrubLoopRange.style.left = `${leftPct}%`;
        els.scrubLoopRange.style.width = `${Math.max(1, rightPct - leftPct)}%`;
        els.scrubLoopRange.classList.remove('hidden');
      } else {
        els.scrubLoopRange.classList.add('hidden');
      }
    }

    if (!track || dur <= 0) return;

    const chapters = player.getEmbeddedChapters(track);
    for (const ch of chapters) {
      if (ch.startTime <= 0) continue;
      const pct = Math.max(0, Math.min(100, (ch.startTime / dur) * 100));
      const tick = document.createElement('button');
      tick.type = 'button';
      tick.className = 'scrub-chapter-tick';
      tick.style.left = `${pct}%`;
      tick.dataset.seekTime = String(ch.startTime);
      tick.title = `${ch.title} (${formatTime(ch.startTime)})`;
      els.scrubMarkers.appendChild(tick);
    }

    const trackBookmarks = state.activeBookBookmarks.filter((bm) => bm.trackId === track.id);
    for (const bm of trackBookmarks) {
      const pct = Math.max(0, Math.min(100, (bm.time / dur) * 100));
      const cat = BOOKMARK_CATEGORIES[bm.category] || BOOKMARK_CATEGORIES.important;
      const dot = document.createElement('button');
      dot.type = 'button';
      dot.className = 'scrub-marker';
      dot.style.left = `${pct}%`;
      dot.style.background = cat.color;
      dot.dataset.seekTime = String(bm.time);
      dot.title = `${bm.title} (${formatTime(bm.time)})`;
      els.scrubMarkers.appendChild(dot);
    }
  }

  function renderChaptersList() {
    const tracks = player.tracks || [];
    els.chaptersCountBadge.textContent = String(tracks.length);

    const bmPerTrack = new Map();
    for (const bm of state.activeBookBookmarks) {
      bmPerTrack.set(bm.trackId, (bmPerTrack.get(bm.trackId) || 0) + 1);
    }

    const query = state.chapterQuery.trim().toLowerCase();
    // Rebuilding the list would otherwise reset its scroll position to the top
    const previousScrollTop = els.chaptersList.scrollTop;
    els.chaptersList.innerHTML = '';

    const activeEmbedded = player.getCurrentEmbeddedChapter();
    const activeSection = player.getCurrentTrack()?.section || '';
    const sectionCounts = new Map();
    for (const t of tracks) {
      if (t.section) sectionCounts.set(t.section, (sectionCounts.get(t.section) || 0) + 1);
    }
    const useCollapsibleSections = !query && sectionCounts.size > 1;
    let lastSection = null;
    let renderedCount = 0;

    tracks.forEach((track, idx) => {
      const chapters = player.getEmbeddedChapters(track);
      const trackMatches = !query || `${track.title} ${track.section || ''} ${track.fileName}`.toLowerCase().includes(query);
      const matchingChapters = query
        ? chapters.filter((ch) => ch.title.toLowerCase().includes(query))
        : chapters;

      if (query && !trackMatches && matchingChapters.length === 0) return;
      renderedCount++;

      const trackSection = track.section || '';
      const isSectionCollapsed = useCollapsibleSections && trackSection && collapsedSections.has(sectionKey(trackSection));

      if (trackSection && trackSection !== lastSection) {
        lastSection = trackSection;
        const count = sectionCounts.get(trackSection) || 0;
        const hasActiveInside = activeSection === trackSection;
        if (useCollapsibleSections) {
          const headingBtn = document.createElement('button');
          headingBtn.type = 'button';
          headingBtn.className = `section-heading section-heading-btn${isSectionCollapsed ? ' is-collapsed' : ''}${hasActiveInside ? ' has-active' : ''}`;
          headingBtn.dataset.toggleSection = trackSection;
          headingBtn.setAttribute('aria-expanded', String(!isSectionCollapsed));
          headingBtn.innerHTML = `<span class="section-heading-left"><span class="section-chevron" aria-hidden="true">▾</span><span>${escapeHtml(trackSection)}</span></span><span class="section-count mono">${count}</span>`;
          els.chaptersList.appendChild(headingBtn);
        } else {
          const heading = document.createElement('div');
          heading.className = 'section-heading';
          heading.textContent = trackSection;
          els.chaptersList.appendChild(heading);
        }
      }

      if (isSectionCollapsed && !state.managingChapters) {
        return;
      }

      const isActive = idx === player.currentTrackIndex;
      const progress = getTrackProgress(
        track,
        isActive ? { currentTime: player.currentTime, duration: player.duration } : null
      );
      const isCompleted = progress.completed;
      const badge = formatTrackProgressBadge(progress);
      const bmCount = bmPerTrack.get(track.id) || 0;
      const showSub = badge.show || chapters.length > 0 || bmCount > 0;
      const row = document.createElement('button');
      row.type = 'button';
      row.className = `chapter-row${isActive ? ' active' : ''}${isCompleted ? ' completed' : ''}`;
      row.dataset.trackIdx = String(idx);
      row.innerHTML = `
        <span class="chapter-num">${isActive && player.isPlaying ? EQ_BARS_MARKUP : isCompleted ? ICONS.check : idx + 1}</span>
        <div class="chapter-info">
          <div class="chapter-title" title="${escapeHtml(track.title)}">${escapeHtml(track.title)}</div>
          <div class="chapter-sub${showSub ? '' : ' hidden'}">
            <span class="chapter-progress-tag mono${badge.isDone ? ' is-done' : ''}${badge.show ? '' : ' hidden'}" data-role="track-progress">${badge.text}</span>
            ${chapters.length > 0 ? `<span>${chapters.length} chapters</span>` : ''}
            ${bmCount > 0 ? `<span>★ ${bmCount}</span>` : ''}
          </div>
        </div>
        <span class="chapter-duration">${track.duration ? formatTime(track.duration) : '--:--'}</span>
        <span class="chapter-mini-bar" aria-hidden="true"><span class="chapter-mini-bar-fill" data-role="track-bar-fill" style="width: ${progress.percent}%"></span></span>
      `;

      if (state.managingChapters) {
        const wrap = document.createElement('div');
        wrap.className = 'chapter-item-wrap';
        wrap.appendChild(row);

        const controls = document.createElement('div');
        controls.className = 'chapter-manage-actions';
        controls.innerHTML = `
          <button class="icon-btn btn-xs${isCompleted ? ' is-completed-toggle' : ''}" type="button" data-track-action="toggle-complete" data-track-idx="${idx}" title="${isCompleted ? 'Mark unplayed' : 'Mark completed'}" aria-label="${isCompleted ? 'Mark chapter unplayed' : 'Mark chapter completed'}" aria-pressed="${String(isCompleted)}">${ICONS.check}</button>
          <button class="icon-btn btn-xs" type="button" data-track-action="up" data-track-idx="${idx}" title="Move Up" aria-label="Move chapter up" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button class="icon-btn btn-xs" type="button" data-track-action="down" data-track-idx="${idx}" title="Move Down" aria-label="Move chapter down" ${idx === tracks.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="icon-btn btn-xs" type="button" data-track-action="rename" data-track-idx="${idx}" title="Rename Chapter" aria-label="Rename chapter">${ICONS.edit}</button>
          <button class="icon-btn btn-xs icon-btn-danger" type="button" data-track-action="delete" data-track-idx="${idx}" title="Delete Chapter" aria-label="Delete chapter">${ICONS.trash}</button>
        `;
        wrap.appendChild(controls);
        els.chaptersList.appendChild(wrap);
      } else {
        els.chaptersList.appendChild(row);
      }

      const subChaptersToShow = trackMatches ? chapters : matchingChapters;
      if (subChaptersToShow.length > 0) {
        const subList = document.createElement('div');
        subList.className = 'subchapter-list';
        for (const ch of subChaptersToShow) {
          const isSubActive = isActive && activeEmbedded && activeEmbedded.index === ch.index;
          const subRow = document.createElement('button');
          subRow.type = 'button';
          subRow.className = `subchapter-row ${isSubActive ? 'active' : ''}`;
          subRow.dataset.trackIdx = String(idx);
          subRow.dataset.subchapterIdx = String(ch.index);
          subRow.dataset.subchapterTime = String(ch.startTime);
          subRow.innerHTML = `
            <span class="subchapter-title" title="${escapeHtml(ch.title)}">${escapeHtml(ch.title)}</span>
            <span class="subchapter-time">${formatTime(ch.startTime)}</span>
          `;
          subList.appendChild(subRow);
        }
        els.chaptersList.appendChild(subList);
      }
    });

    if (tracks.length > 0 && renderedCount === 0 && query) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.padding = '24px 14px';
      empty.textContent = `No chapters matching "${state.chapterQuery.trim()}".`;
      els.chaptersList.appendChild(empty);
      return;
    }

    els.chaptersList.scrollTop = previousScrollTop;
    scrollActiveChapterIntoView();
    updateJumpToCurrentVisibility();
  }

  function renderBookmarksPanel() {
    const totalCount = state.activeBookBookmarks.length;
    const hasBookmarks = totalCount > 0;
    els.bookmarksCountBadge.textContent = String(totalCount);

    els.bookmarksToolbar?.classList.toggle('hidden', !hasBookmarks);
    els.copyBookmarksMdBtn.classList.toggle('hidden', !hasBookmarks);
    els.exportBookmarksMdBtn.classList.toggle('hidden', !hasBookmarks);
    els.exportBookmarksJsonBtn.classList.toggle('hidden', !hasBookmarks);

    const presentCategories = new Set(state.activeBookBookmarks.map((bm) => bm.category || 'important'));
    if (state.bookmarkCategory && state.bookmarkCategory !== 'all') {
      presentCategories.add(state.bookmarkCategory);
    }
    const showFilterChips = hasBookmarks && (presentCategories.size > 1 || state.bookmarkCategory !== 'all');
    els.bookmarkFilterChips.classList.toggle('hidden', !showFilterChips);
    els.bookmarkFilterChips.innerHTML = '';

    if (showFilterChips) {
      const allChip = document.createElement('button');
      allChip.type = 'button';
      allChip.className = `filter-chip ${state.bookmarkCategory === 'all' ? 'active' : ''}`;
      allChip.dataset.filterCategory = 'all';
      allChip.textContent = 'All';
      els.bookmarkFilterChips.appendChild(allChip);

      for (const cat of Object.values(BOOKMARK_CATEGORIES)) {
        if (!presentCategories.has(cat.id)) continue;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `filter-chip ${state.bookmarkCategory === cat.id ? 'active' : ''}`;
        chip.dataset.filterCategory = cat.id;
        chip.innerHTML = `<span class="cat-dot" style="background:${cat.color}"></span>${escapeHtml(cat.label)}`;
        els.bookmarkFilterChips.appendChild(chip);
      }
    }

    const filtered = filterBookmarks(state.activeBookBookmarks, {
      query: state.bookmarkQuery,
      category: state.bookmarkCategory,
    });
    const sorted = sortBookmarks(filtered, state.bookmarkSort);

    els.bookmarksList.innerHTML = '';
    if (sorted.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.padding = '24px 14px';
      empty.textContent = state.activeBookBookmarks.length === 0
        ? 'No bookmarks yet. Press B for a quick bookmark or Shift+B to add a study note.'
        : 'No bookmarks match your filter.';
      els.bookmarksList.appendChild(empty);
      return;
    }

    for (const bm of sorted) {
      const cat = BOOKMARK_CATEGORIES[bm.category] || BOOKMARK_CATEGORIES.important;
      const card = document.createElement('div');
      card.className = 'bookmark-card';
      card.dataset.bmId = bm.id;
      card.innerHTML = `
        <div class="bookmark-card-top">
          <span class="bookmark-cat-label">
            <span class="cat-dot" style="background:${cat.color}"></span>
            ${escapeHtml(cat.label)} · ${formatSpeed(bm.speed || 1)}
          </span>
          <button class="bookmark-jump-btn" type="button" data-jump-bm="${escapeHtml(bm.id)}" title="Jump to timestamp">${formatTime(bm.time)}</button>
        </div>
        <div class="bookmark-title">${escapeHtml(bm.title)}</div>
        <div class="bookmark-chapter-sub">${escapeHtml(bm.trackTitle)}</div>
        ${bm.note ? `<p class="bookmark-note">${escapeHtml(bm.note)}</p>` : ''}
        <div class="bookmark-actions">
          <button class="btn btn-secondary btn-xs" data-bm-action="edit" type="button">Edit</button>
          <button class="btn btn-danger btn-xs" data-bm-action="delete" type="button">Delete</button>
        </div>
      `;
      els.bookmarksList.appendChild(card);
    }
  }

  function updateMiniPlayer() {
    const show = state.view === 'library' && Boolean(player.book);
    els.miniPlayer.classList.toggle('hidden', !show);
    if (!show) return;

    const coverKey = `${player.book.id}:${player.book.coverDataUrl || ''}`;
    if (coverKey !== lastMiniCoverKey) {
      lastMiniCoverKey = coverKey;
      els.miniCover.innerHTML = bookCoverMarkup(player.book);
    }

    els.miniBookTitle.textContent = player.book.title;
    const ch = player.getCurrentEmbeddedChapter();
    const trackLabel = ch ? `${player.getCurrentTrack()?.title || ''} — ${ch.title}` : (player.getCurrentTrack()?.title || '');
    els.miniTrackTitle.textContent = `${trackLabel} · ${formatTime(player.currentTime)}`;
    els.miniSpeedBadge.textContent = formatSpeed(player.playbackRate);
    els.miniPlayPauseBtn.innerHTML = player.isPlaying ? ICONS.pause : ICONS.play;
    els.miniPlayPauseBtn.setAttribute('aria-label', player.isPlaying ? 'Pause' : 'Play');

    if (els.miniProgressFill) {
      const bp = player.getBookProgress();
      const pct = bp.totalDuration > 0
        ? (bp.percent || 0)
        : (player.duration > 0 ? Math.min(100, ((player.currentTime || 0) / player.duration) * 100) : 0);
      els.miniProgressFill.style.width = `${pct}%`;
    }
  }

  function renderPlayerAll() {
    if (!player.book) return;
    renderBookHeader();
    renderTransportState();
    renderTimeAndProgress(player.getState());
    renderSpeedControls(player.playbackRate);
    renderLoopControls();
    renderScrubMarkers();
    renderChaptersList();
    renderBookmarksPanel();
    updateMiniPlayer();
  }

  return {
    renderPlayerAll,
    renderBookHeader,
    renderTransportState,
    syncActiveChapterHighlight,
    renderTimeAndProgress,
    renderSpeedControls,
    renderLoopControls,
    renderScrubMarkers,
    renderChaptersList,
    renderBookmarksPanel,
    updateMiniPlayer,
    scrollActiveChapterIntoView,
    updateJumpToCurrentVisibility,
    applyAmbientColor,
    clearAmbientColor,
  };
}

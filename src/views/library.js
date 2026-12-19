import { calcSpeedAdjustedTime, formatDurationHuman, formatSpeed, formatTime, naturalCompare } from '../formats.js';
import { getStorageEstimate, isStoragePersisted } from '../db.js';
import { bookCoverMarkup, escapeHtml, ICONS } from '../ui-utils.js';

export function computeBookProgressPct(book) {
  const total = book.totalDuration || 0;
  if (total <= 0) return 0;

  if (Number.isFinite(book.bookTime) && book.bookTime >= 0) {
    return Math.min(100, Math.round((book.bookTime / total) * 100));
  }

  return Math.min(100, Math.round(((book.currentTime || 0) / total) * 100));
}

export function getBookStatus(book) {
  if (!book) return 'unstarted';
  // "Completed" makes Listen Again reset all progress, so it must mean finished:
  // the completed flag, or within a few seconds of the end (not a rounded 99%,
  // which on a 20-hour book still leaves ~15 minutes unheard)
  const total = book.totalDuration || 0;
  if (Boolean(book.completed) || (total > 0 && Number.isFinite(book.bookTime) && total - book.bookTime <= 5)) {
    return 'completed';
  }
  if ((book.bookTime || 0) > 5 || (book.currentTime || 0) > 5) {
    return 'in-progress';
  }
  return 'unstarted';
}

export function filterAndSortBooks(books, { query = '', filter = 'all', sort = 'recent' } = {}) {
  const q = String(query || '').trim().toLowerCase();
  const filtered = (books || []).filter((book) => {
    if (filter && filter !== 'all' && getBookStatus(book) !== filter) {
      return false;
    }
    if (!q) return true;
    return (
      (book.title || '').toLowerCase().includes(q) ||
      (book.author || '').toLowerCase().includes(q)
    );
  });

  const sorted = [...filtered];
  if (sort === 'title') {
    sorted.sort((a, b) => naturalCompare(a.title || '', b.title || ''));
  } else if (sort === 'progress') {
    sorted.sort((a, b) => {
      const diff = computeBookProgressPct(b) - computeBookProgressPct(a);
      if (diff !== 0) return diff;
      return (b.lastPlayedAt || b.createdAt || 0) - (a.lastPlayedAt || a.createdAt || 0);
    });
  } else if (sort === 'duration') {
    sorted.sort((a, b) => (b.totalDuration || 0) - (a.totalDuration || 0));
  } else {
    sorted.sort((a, b) => (b.lastPlayedAt || b.createdAt || 0) - (a.lastPlayedAt || a.createdAt || 0));
  }
  return sorted;
}

export function createLibraryView({ els, state, player, onOpenBook, onEditBook, onDeleteBook }) {
  function closeCardMenus() {
    for (const menu of els.booksGrid.querySelectorAll('.card-menu-popover:not(.hidden)')) {
      menu.classList.add('hidden');
      menu.closest('.card-menu-wrap')?.querySelector('[data-action="menu"]')?.setAttribute('aria-expanded', 'false');
    }
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.card-menu-wrap')) {
      closeCardMenus();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeCardMenus();
    }
  });

  els.booksGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const card = btn.closest('article[data-book-id]');
    if (!card) return;
    const book = state.books.find((b) => b.id === card.dataset.bookId);
    if (!book) return;

    const action = btn.dataset.action;
    if (action === 'menu') {
      const wrap = btn.closest('.card-menu-wrap');
      const popover = wrap?.querySelector('.card-menu-popover');
      const willOpen = popover?.classList.contains('hidden');
      closeCardMenus();
      if (willOpen && popover) {
        popover.classList.remove('hidden');
        btn.setAttribute('aria-expanded', 'true');
      }
      return;
    }

    closeCardMenus();
    if (action === 'open') onOpenBook(book.id, true);
    else if (action === 'edit') onEditBook(book);
    else if (action === 'delete') onDeleteBook(book);
  });

  async function refreshStorageInfo() {
    const [est, persisted] = await Promise.all([getStorageEstimate(), isStoragePersisted()]);
    const persistLabel = persisted === true
      ? ' · Persistent'
      : persisted === false
        ? ' · Best-effort'
        : '';

    if (!est || !Number.isFinite(est.usage)) {
      els.storageInfo.textContent = `Offline IndexedDB Ready${persistLabel}`;
      return;
    }
    const mb = (est.usage / (1024 * 1024)).toFixed(1);
    if (est.quota) {
      const gb = (est.quota / (1024 * 1024 * 1024)).toFixed(1);
      els.storageInfo.textContent = `${mb} MB used · ${gb} GB available${persistLabel}`;
    } else {
      els.storageInfo.textContent = `${mb} MB stored offline${persistLabel}`;
    }
  }

  function bookPrimaryLabel(book, isActive) {
    if (isActive && player.isPlaying) return 'Playing…';
    const status = getBookStatus(book);
    if (status === 'completed') return 'Listen Again';
    if (status === 'in-progress') return 'Continue Listening';
    return 'Start Listening';
  }

  function formatRemainingBookLabel(book, currentTime = book.currentTime || 0, bookTime = book.bookTime, rate = book.playbackRate || 1) {
    const total = book.totalDuration || 0;
    const status = getBookStatus(book);
    if (status === 'completed') return 'Done';
    if (total > 0 && status === 'in-progress') {
      const elapsed = Number.isFinite(bookTime) ? bookTime : currentTime;
      const rawRem = Math.max(0, total - elapsed);
      const adjRem = calcSpeedAdjustedTime(rawRem, rate);
      return `${formatDurationHuman(adjRem)} left`;
    }
    return formatTime(currentTime);
  }

  function renderBooksGrid() {
    const filtered = filterAndSortBooks(state.books, {
      query: state.libraryQuery,
      filter: state.libraryFilter,
      sort: state.librarySort,
    });

    els.dropZone.classList.toggle('compact', state.books.length > 0);
    els.libraryToolbar?.classList.toggle('hidden', state.books.length === 0);
    els.booksGrid.innerHTML = '';

    if (state.books.length > 0 && filtered.length === 0) {
      const noMatch = document.createElement('div');
      noMatch.className = 'empty-state';
      const query = state.libraryQuery.trim();
      noMatch.textContent = query
        ? `No textbooks matching "${query}".`
        : 'No textbooks match the selected filter.';
      els.booksGrid.appendChild(noMatch);
      return;
    }

    for (const book of filtered) {
      const total = book.totalDuration || 0;
      const pct = computeBookProgressPct(book);
      const bmCount = state.bookmarkCountsByBook.get(book.id) || 0;
      const isActive = player.book?.id === book.id;
      const status = getBookStatus(book);
      const rate = book.playbackRate || 1;
      const showSpeed = Math.abs(rate - 1) >= 0.005;
      const count = book.trackCount || 0;
      const chapterPosLabel = status === 'unstarted'
        ? `${count} ${count === 1 ? 'chapter' : 'chapters'}`
        : `Ch ${(book.currentTrackIndex || 0) + 1} of ${count || 1} · ${pct}%`;
      const rightLabel = status === 'unstarted'
        ? 'Not started'
        : formatRemainingBookLabel(book);

      const card = document.createElement('article');
      card.className = `book-card${isActive ? ' is-active' : ''}`;
      card.dataset.bookId = book.id;
      card.innerHTML = `
        <div class="book-card-top">
          <button class="book-cover book-cover-btn" data-action="open" type="button" aria-label="Open ${escapeHtml(book.title)}">${bookCoverMarkup(book)}</button>
          <div class="book-card-info">
            <h3 class="book-card-title">
              <button class="book-title-btn" data-action="open" type="button">${escapeHtml(book.title)}</button>
            </h3>
            <p class="book-card-author">${escapeHtml(book.author || 'Unknown Author')}</p>
            <div class="book-badges">
              <span class="meta-badge">${formatDurationHuman(total)}</span>
              <span class="meta-badge accent mono${showSpeed ? '' : ' hidden'}" data-role="speed">${formatSpeed(rate)}</span>
              ${status === 'completed' ? '<span class="meta-badge completed">Completed ✓</span>' : ''}
              ${bmCount > 0 ? `<span class="meta-badge">★ ${bmCount}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="book-progress-wrap">
          <div class="book-progress-bar">
            <div class="book-progress-fill" data-role="progress-fill" style="width: ${pct}%"></div>
          </div>
          <div class="book-progress-labels">
            <span data-role="chapter-pos">${chapterPosLabel}</span>
            <span data-role="time-pos" class="mono">${rightLabel}</span>
          </div>
        </div>
        <div class="book-card-actions">
          <button class="btn btn-primary btn-sm btn-resume" data-action="open" type="button">
            ${bookPrimaryLabel(book, isActive)}
          </button>
          <div class="card-menu-wrap">
            <button class="icon-btn card-menu-btn" data-action="menu" type="button" title="More actions" aria-label="More options for ${escapeHtml(book.title)}" aria-haspopup="menu" aria-expanded="false">⋯</button>
            <div class="card-menu-popover hidden" role="menu">
              <button class="card-menu-item" data-action="edit" type="button" role="menuitem">${ICONS.edit}<span>Edit details</span></button>
              <button class="card-menu-item is-danger" data-action="delete" type="button" role="menuitem">${ICONS.trash}<span>Delete textbook</span></button>
            </div>
          </div>
        </div>
      `;
      els.booksGrid.appendChild(card);
    }
  }

  function updateActiveBookStatus() {
    const activeId = player.book?.id;
    for (const card of els.booksGrid.querySelectorAll('article[data-book-id]')) {
      const id = card.dataset.bookId;
      const book = state.books.find((b) => b.id === id);
      const openBtn = card.querySelector('.btn-resume[data-action="open"]');
      if (!openBtn) continue;

      if (id === activeId && player.book) {
        card.classList.add('is-active');
        openBtn.textContent = bookPrimaryLabel(player.book, true);
        const bp = player.getBookProgress();
        const pct = Math.min(100, Math.round(bp.percent || 0));
        const fill = card.querySelector('[data-role="progress-fill"]');
        const chPos = card.querySelector('[data-role="chapter-pos"]');
        const timePos = card.querySelector('[data-role="time-pos"]');
        const speedEl = card.querySelector('[data-role="speed"]');
        if (fill) fill.style.width = `${pct}%`;
        if (chPos) chPos.textContent = `Ch ${(player.currentTrackIndex || 0) + 1} of ${player.book.trackCount || 1} · ${pct}%`;
        if (timePos) {
          timePos.textContent = formatRemainingBookLabel(
            player.book,
            player.currentTime || 0,
            bp.currentBookTime,
            player.playbackRate || 1
          );
        }
        if (speedEl) {
          const rate = player.playbackRate || 1;
          speedEl.textContent = formatSpeed(rate);
          speedEl.classList.toggle('hidden', Math.abs(rate - 1) < 0.005);
        }
      } else {
        card.classList.remove('is-active');
        openBtn.textContent = book ? bookPrimaryLabel(book, false) : 'Start Listening';
      }
    }
  }

  return {
    renderBooksGrid,
    updateActiveBookStatus,
    refreshStorageInfo,
  };
}

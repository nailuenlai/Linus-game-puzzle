import { getCacheStorageStats, isUrlCached } from '../core/offlineManager';
import {
  MAX_STORED_PHOTOS,
  formatBytes,
  getPhotoStorageStats,
  listStoredPhotos,
  type StoredPhotoRecord,
} from '../core/photoStore';
import { BUILTIN_PUZZLES, DIFFICULTIES, SNAP_HINT_OPTIONS } from '../core/puzzles';
import { loadProgress } from '../core/storage';
import { triggerAllPointerResets } from '../core/touchDefense';
import type {
  DifficultyOption,
  PuzzleDefinition,
  SnapHintLevel,
} from '../core/types';

export interface GalleryModalCallbacks {
  getSelection: () => {
    puzzleId: string;
    difficulty: DifficultyOption;
    snapHintLevel: SnapHintLevel;
  };
  onSelectDifficulty: (difficulty: DifficultyOption) => void;
  onSelectSnapHint: (level: SnapHintLevel) => void;
  onSelectBuiltin: (puzzle: PuzzleDefinition) => void;
  onSelectStoredPhoto: (photo: StoredPhotoRecord) => void;
  onUploadPhoto: (file: File) => void;
  onDeleteStoredPhoto: (photoId: string) => void;
  onClearAllPhotos: () => void;
  onClearOfflineCaches: () => void;
  onRestartPuzzle: () => void;
  onUnavailableOfflineClick: () => void;
}

/**
 * Manages the Gallery, My Photos (IndexedDB), Difficulty Selector,
 * Magnetic Snap Hint Selector, and Storage & Offline Cache panel,
 * including thumbnail Object URL cleanup.
 */
export class GalleryModal {
  private modalEl: HTMLElement;
  private galleryGridEl: HTMLElement;
  private myPhotosGridEl: HTMLElement;
  private myPhotosEmptyEl: HTMLElement;
  private myPhotosQuotaPillEl: HTMLElement;
  private difficultyRowEl: HTMLElement;
  private snapHintRowEl: HTMLElement;
  private snapHintDescEl: HTMLElement;
  private customPhotoInput: HTMLInputElement;
  private offlineStatusBadgeEl: HTMLElement;
  private storageMeterFillEl: HTMLElement;
  private storagePhotosValEl: HTMLElement;
  private storageCacheValEl: HTMLElement;
  private clearPhotosBtn: HTMLButtonElement;
  private clearCacheBtn: HTMLButtonElement;
  private callbacks: GalleryModalCallbacks;
  private thumbUrls: string[] = [];

  constructor(opts: {
    modalEl: HTMLElement;
    closeBtnEl: HTMLElement;
    galleryGridEl: HTMLElement;
    myPhotosGridEl: HTMLElement;
    myPhotosEmptyEl: HTMLElement;
    myPhotosQuotaPillEl: HTMLElement;
    difficultyRowEl: HTMLElement;
    snapHintRowEl: HTMLElement;
    snapHintDescEl: HTMLElement;
    customPhotoInput: HTMLInputElement;
    offlineStatusBadgeEl: HTMLElement;
    storageMeterFillEl: HTMLElement;
    storagePhotosValEl: HTMLElement;
    storageCacheValEl: HTMLElement;
    clearPhotosBtn: HTMLButtonElement;
    clearCacheBtn: HTMLButtonElement;
    restartBtn: HTMLButtonElement;
    callbacks: GalleryModalCallbacks;
  }) {
    this.modalEl = opts.modalEl;
    this.galleryGridEl = opts.galleryGridEl;
    this.myPhotosGridEl = opts.myPhotosGridEl;
    this.myPhotosEmptyEl = opts.myPhotosEmptyEl;
    this.myPhotosQuotaPillEl = opts.myPhotosQuotaPillEl;
    this.difficultyRowEl = opts.difficultyRowEl;
    this.snapHintRowEl = opts.snapHintRowEl;
    this.snapHintDescEl = opts.snapHintDescEl;
    this.customPhotoInput = opts.customPhotoInput;
    this.offlineStatusBadgeEl = opts.offlineStatusBadgeEl;
    this.storageMeterFillEl = opts.storageMeterFillEl;
    this.storagePhotosValEl = opts.storagePhotosValEl;
    this.storageCacheValEl = opts.storageCacheValEl;
    this.clearPhotosBtn = opts.clearPhotosBtn;
    this.clearCacheBtn = opts.clearCacheBtn;
    this.callbacks = opts.callbacks;

    opts.closeBtnEl.addEventListener('click', () => this.close());
    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) this.close();
    });

    this.customPhotoInput.addEventListener('change', () => {
      const file = this.customPhotoInput.files?.[0];
      this.customPhotoInput.value = '';
      if (!file) return;
      this.callbacks.onUploadPhoto(file);
    });

    this.clearPhotosBtn.addEventListener('click', () => {
      this.callbacks.onClearAllPhotos();
    });

    this.clearCacheBtn.addEventListener('click', () => {
      this.callbacks.onClearOfflineCaches();
    });

    opts.restartBtn.addEventListener('click', () => {
      this.close();
      this.callbacks.onRestartPuzzle();
    });
  }

  public isOpen(): boolean {
    return this.modalEl.classList.contains('is-open');
  }

  public open(): void {
    triggerAllPointerResets();
    void this.refresh();
    this.modalEl.classList.add('is-open');
    this.modalEl.setAttribute('aria-hidden', 'false');
  }

  public close(): void {
    this.modalEl.classList.remove('is-open');
    this.modalEl.setAttribute('aria-hidden', 'true');
    this.revokeThumbUrls();
  }

  public syncOnlineStatus(isOffline: boolean): void {
    this.offlineStatusBadgeEl.textContent = isOffline ? '離線模式中' : '離線就緒';
    this.offlineStatusBadgeEl.classList.toggle('is-offline', isOffline);
  }

  private revokeThumbUrls(): void {
    for (const url of this.thumbUrls) {
      URL.revokeObjectURL(url);
    }
    this.thumbUrls = [];
  }

  private renderSnapHintControls(activeLevel: SnapHintLevel): void {
    const activeOption =
      SNAP_HINT_OPTIONS.find((item) => item.id === activeLevel) ?? SNAP_HINT_OPTIONS[0];
    this.snapHintDescEl.textContent = activeOption.description;

    this.snapHintRowEl.innerHTML = '';
    for (const opt of SNAP_HINT_OPTIONS) {
      const isSelected = opt.id === activeLevel;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `snap-hint-chip ${isSelected ? 'is-active' : ''}`;
      btn.dataset.snapHint = opt.id;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', String(isSelected));
      btn.textContent = opt.label;
      btn.addEventListener('click', () => {
        if (opt.id === this.callbacks.getSelection().snapHintLevel) return;
        this.callbacks.onSelectSnapHint(opt.id);
        this.renderSnapHintControls(opt.id);
      });
      this.snapHintRowEl.appendChild(btn);
    }
  }

  public async refresh(): Promise<void> {
    const isOffline = navigator.onLine === false;
    this.syncOnlineStatus(isOffline);
    this.revokeThumbUrls();

    const {
      puzzleId: activePuzzleId,
      difficulty,
      snapHintLevel,
    } = this.callbacks.getSelection();

    // 1. Difficulty chips
    this.difficultyRowEl.innerHTML = '';
    for (const diff of DIFFICULTIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `diff-chip ${diff.id === difficulty.id ? 'is-active' : ''}`;
      btn.dataset.difficultyId = diff.id;
      btn.textContent = `${diff.label} (${diff.cols}×${diff.rows})`;
      btn.addEventListener('click', () => {
        if (diff.id === difficulty.id) return;
        this.close();
        this.callbacks.onSelectDifficulty(diff);
      });
      this.difficultyRowEl.appendChild(btn);
    }

    // 1b. Magnetic snap hint selector
    this.renderSnapHintControls(snapHintLevel);

    // 2. Stored "My Photos" library from IndexedDB
    const storedPhotos = await listStoredPhotos();
    this.myPhotosQuotaPillEl.textContent = `${storedPhotos.length} / ${MAX_STORED_PHOTOS} 張`;
    this.myPhotosGridEl.innerHTML = '';
    this.myPhotosEmptyEl.hidden = storedPhotos.length > 0;

    for (const photo of storedPhotos) {
      const saved = loadProgress(photo.id, difficulty.id);
      const placedCount = saved?.placedIds.length ?? 0;
      const total = difficulty.total;
      const isSelected = photo.id === activePuzzleId;
      const thumbUrl = URL.createObjectURL(photo.thumbBlob);
      this.thumbUrls.push(thumbUrl);

      const wrap = document.createElement('div');
      wrap.className = 'photo-card-wrap';

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `artwork-card ${isSelected ? 'is-selected' : ''}`;
      card.dataset.photoId = photo.id;
      card.innerHTML = `
        <div class="artwork-thumb-wrap">
          <img src="${thumbUrl}" alt="${photo.title}" />
          ${
            placedCount > 0
              ? `<span class="artwork-progress-badge">${
                  placedCount >= total ? '已完成' : `${placedCount}/${total}`
                }</span>`
              : ''
          }
          <span class="artwork-offline-badge">離線可用</span>
        </div>
        <div class="artwork-meta">
          <strong>${photo.title}</strong>
          <span>${formatBytes(photo.byteSize)}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        this.close();
        this.callbacks.onSelectStoredPhoto(photo);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'photo-delete-btn';
      delBtn.dataset.deletePhotoId = photo.id;
      delBtn.setAttribute('aria-label', `刪除 ${photo.title}`);
      delBtn.innerHTML = `
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      `;
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.callbacks.onDeleteStoredPhoto(photo.id);
      });

      wrap.appendChild(card);
      wrap.appendChild(delBtn);
      this.myPhotosGridEl.appendChild(wrap);
    }

    // 3. Built-in gallery artworks (matching Canvas CORS mode so SW ART_CACHE is shared)
    const cachedFlags = await Promise.all(
      BUILTIN_PUZZLES.map((p) => isUrlCached(p.imageUrl))
    );

    this.galleryGridEl.innerHTML = '';
    BUILTIN_PUZZLES.forEach((puzzle, idx) => {
      const saved = loadProgress(puzzle.id, difficulty.id);
      const placedCount = saved?.placedIds.length ?? 0;
      const total = difficulty.total;
      const isSelected = puzzle.id === activePuzzleId;
      const isCached = cachedFlags[idx];
      const unavailableOffline = isOffline && !isCached;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `artwork-card ${isSelected ? 'is-selected' : ''} ${
        unavailableOffline ? 'is-unavailable' : ''
      }`;
      card.innerHTML = `
        <div class="artwork-thumb-wrap">
          ${
            unavailableOffline
              ? ''
              : `<img src="${puzzle.imageUrl}" alt="${puzzle.title}" crossorigin="anonymous" loading="lazy" />`
          }
          ${
            placedCount > 0
              ? `<span class="artwork-progress-badge">${
                  placedCount >= total ? '已完成' : `${placedCount}/${total}`
                }</span>`
              : ''
          }
          ${
            isCached
              ? '<span class="artwork-offline-badge">離線可用</span>'
              : unavailableOffline
                ? '<span class="artwork-offline-badge is-needs-net">需連線</span>'
                : ''
          }
        </div>
        <div class="artwork-meta">
          <strong>${puzzle.title}</strong>
          <span>${puzzle.subtitle}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        if (unavailableOffline) {
          this.callbacks.onUnavailableOfflineClick();
          return;
        }
        this.close();
        this.callbacks.onSelectBuiltin(puzzle);
      });
      this.galleryGridEl.appendChild(card);
    });

    // 4. Storage & Offline Cache stats
    const [photoStats, cacheStats] = await Promise.all([
      getPhotoStorageStats(),
      getCacheStorageStats(),
    ]);

    const ratio = Math.min(100, Math.round((photoStats.totalBytes / photoStats.maxBytes) * 100));
    this.storageMeterFillEl.style.width = `${photoStats.totalBytes > 0 ? Math.max(4, ratio) : 0}%`;
    this.storagePhotosValEl.textContent = `${photoStats.count} 張 · ${formatBytes(photoStats.totalBytes)}`;
    this.storageCacheValEl.textContent = cacheStats.supported
      ? `${formatBytes(cacheStats.totalCacheBytes)}${
          cacheStats.runtimeArtCount > 0 ? `（含 ${cacheStats.runtimeArtCount} 張內建圖）` : ''
        }`
      : '不支援';
    this.clearPhotosBtn.disabled = photoStats.count === 0;
    this.clearCacheBtn.disabled = !cacheStats.supported || cacheStats.totalCacheBytes === 0;
  }
}

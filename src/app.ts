import { soundEngine } from './core/audio';
import {
  clearOfflineCaches,
  getCacheStorageStats,
  isUrlCached,
  registerOfflineServiceWorker,
} from './core/offlineManager';
import {
  MAX_STORED_PHOTOS,
  clearAllStoredPhotos,
  deleteStoredPhoto,
  formatBytes,
  getPhotoStorageStats,
  getStoredPhoto,
  listStoredPhotos,
  saveUploadedPhoto,
  touchStoredPhoto,
  type StoredPhotoRecord,
} from './core/photoStore';
import {
  BUILTIN_PUZZLES,
  DEFAULT_DIFFICULTY_ID,
  DEFAULT_PUZZLE_ID,
  DIFFICULTIES,
} from './core/puzzles';
import { createPuzzleSession, type PuzzleSession } from './core/puzzleEngine';
import {
  clearProgress,
  loadPrefs,
  loadProgress,
  savePrefs,
  saveProgress,
} from './core/storage';
import {
  bindInstantButton,
  installGlobalTouchDefense,
  registerPointerResetHook,
  triggerAllPointerResets,
} from './core/touchDefense';
import type { DifficultyOption, PuzzleDefinition, PuzzlePiece, ViewMode } from './core/types';
import { BoardRenderer } from './ui/boardRenderer';
import { DragOverlay } from './ui/dragOverlay';
import { MagnifierPopup } from './ui/magnifier';
import { PipRenderer } from './ui/pipRenderer';
import { TableView } from './ui/tableView';

const DRAG_THRESHOLD_PX = 10;
const LONG_PRESS_MS = 270;
const AUTO_SWITCH_DISTANCE_PX = 52;
const EDGE_DWELL_MS = 250;
const EDGE_ZONE_PX = 46;
const SNAP_RADIUS_RATIO = 0.42; // 42% of board cell width (within 35%-45% spec)

interface ActivePieceInteraction {
  pointerId: number;
  pointerType: string;
  piece: PuzzlePiece;
  slotEl: HTMLElement;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  phase: 'pending' | 'magnifying' | 'dragging';
  longPressTimer: number | null;
  edgeDwellTimer: number | null;
  inSnapZone: boolean;
}

interface SwipeState {
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
}

export class PuzzleApp {
  private appEl: HTMLElement;
  private stageEl: HTMLElement;
  private boardViewEl: HTMLElement;
  private tableViewEl: HTMLElement;
  private pipCardEl: HTMLElement;
  private pipCountEl: HTMLElement;
  private dockBoardBtn: HTMLButtonElement;
  private dockTableBtn: HTMLButtonElement;
  private dockTableCountEl: HTMLElement;
  private dockIndicatorEl: HTMLElement;
  private headerTitleEl: HTMLElement;
  private headerProgressEl: HTMLElement;
  private offlinePillEl: HTMLElement;
  private guideBtn: HTMLButtonElement;
  private soundBtn: HTMLButtonElement;
  private galleryBtn: HTMLButtonElement;
  private galleryModalEl: HTMLElement;
  private galleryGridEl: HTMLElement;
  private myPhotosGridEl: HTMLElement;
  private myPhotosEmptyEl: HTMLElement;
  private myPhotosQuotaPillEl: HTMLElement;
  private difficultyRowEl: HTMLElement;
  private customPhotoInput: HTMLInputElement;
  private offlineStatusBadgeEl: HTMLElement;
  private storageMeterFillEl: HTMLElement;
  private storagePhotosValEl: HTMLElement;
  private storageCacheValEl: HTMLElement;
  private clearPhotosBtn: HTMLButtonElement;
  private clearCacheBtn: HTMLButtonElement;
  private victoryModalEl: HTMLElement;
  private victoryThumbEl: HTMLImageElement;
  private victoryStatsEl: HTMLElement;
  private loadingEl: HTMLElement;
  private loadingTextEl: HTMLElement;
  private toastEl: HTMLElement;

  private boardRenderer: BoardRenderer;
  private pipRenderer: PipRenderer;
  private dragOverlay: DragOverlay;
  private magnifier: MagnifierPopup;
  private tableView: TableView;

  private session: PuzzleSession | null = null;
  private currentPuzzle: PuzzleDefinition =
    BUILTIN_PUZZLES.find((p) => p.id === DEFAULT_PUZZLE_ID) ?? BUILTIN_PUZZLES[0];
  private currentDifficulty: DifficultyOption =
    DIFFICULTIES.find((d) => d.id === DEFAULT_DIFFICULTY_ID) ?? DIFFICULTIES[1];
  private activePhotoObjectUrl: string | null = null;
  private galleryThumbUrls: string[] = [];
  private view: ViewMode = 'table';
  private showGuide = true;
  private elapsedMs = 0;
  private lastTickTime = 0;
  private interaction: ActivePieceInteraction | null = null;
  private swipe: SwipeState | null = null;
  private toastTimer: number | null = null;
  private isLoading = false;

  constructor() {
    this.appEl = this.mustGet('#app');
    this.stageEl = this.mustGet('#stage');
    this.boardViewEl = this.mustGet('#board-view');
    this.tableViewEl = this.mustGet('#table-view');
    this.pipCardEl = this.mustGet('#pip-card');
    this.pipCountEl = this.mustGet('#pip-count');
    this.dockBoardBtn = this.mustGet('#dock-board-btn');
    this.dockTableBtn = this.mustGet('#dock-table-btn');
    this.dockTableCountEl = this.mustGet('#dock-table-count');
    this.dockIndicatorEl = this.mustGet('#dock-indicator');
    this.headerTitleEl = this.mustGet('#header-title');
    this.headerProgressEl = this.mustGet('#header-progress');
    this.offlinePillEl = this.mustGet('#offline-pill');
    this.guideBtn = this.mustGet('#guide-btn');
    this.soundBtn = this.mustGet('#sound-btn');
    this.galleryBtn = this.mustGet('#gallery-btn');
    this.galleryModalEl = this.mustGet('#gallery-modal');
    this.galleryGridEl = this.mustGet('#gallery-grid');
    this.myPhotosGridEl = this.mustGet('#my-photos-grid');
    this.myPhotosEmptyEl = this.mustGet('#my-photos-empty');
    this.myPhotosQuotaPillEl = this.mustGet('#my-photos-quota-pill');
    this.difficultyRowEl = this.mustGet('#difficulty-row');
    this.customPhotoInput = this.mustGet('#custom-photo-input');
    this.offlineStatusBadgeEl = this.mustGet('#offline-status-badge');
    this.storageMeterFillEl = this.mustGet('#storage-meter-fill');
    this.storagePhotosValEl = this.mustGet('#storage-photos-val');
    this.storageCacheValEl = this.mustGet('#storage-cache-val');
    this.clearPhotosBtn = this.mustGet('#clear-photos-btn');
    this.clearCacheBtn = this.mustGet('#clear-cache-btn');
    this.victoryModalEl = this.mustGet('#victory-modal');
    this.victoryThumbEl = this.mustGet('#victory-thumb');
    this.victoryStatsEl = this.mustGet('#victory-stats');
    this.loadingEl = this.mustGet('#loading-overlay');
    this.loadingTextEl = this.mustGet('#loading-overlay .loading-card span');
    this.toastEl = this.mustGet('#toast');

    this.boardRenderer = new BoardRenderer(
      this.mustGet<HTMLCanvasElement>('#board-canvas'),
      this.mustGet('#board-stage')
    );
    this.pipRenderer = new PipRenderer(
      this.mustGet<HTMLCanvasElement>('#pip-canvas')
    );
    this.dragOverlay = new DragOverlay(
      this.mustGet<HTMLCanvasElement>('#drag-canvas')
    );
    this.magnifier = new MagnifierPopup(
      this.mustGet('#magnifier-popup'),
      this.mustGet<HTMLCanvasElement>('#magnifier-canvas'),
      this.mustGet('#magnifier-badge'),
      this.mustGet('#magnifier-swatch')
    );
    this.tableView = new TableView({
      gridEl: this.mustGet('#piece-grid'),
      emptyEl: this.mustGet('#table-empty'),
      resetFilterBtnEl: this.mustGet('#reset-filter-btn'),
      edgeBtnEl: this.mustGet('#edge-filter-btn'),
      edgeCountEl: this.mustGet('#edge-filter-count'),
      colorTabsEl: this.mustGet('#color-tabs'),
      callbacks: {
        onPiecePointerDown: (piece, slotEl, e) =>
          this.handlePiecePointerDown(piece, slotEl, e),
        onFilterChanged: () => {
          soundEngine.unlock();
          soundEngine.playSwitch();
        },
      },
    });
  }

  private mustGet<T extends HTMLElement = HTMLElement>(selector: string): T {
    const el = document.querySelector<T>(selector);
    if (!el) throw new Error(`找不到必要元素：${selector}`);
    return el;
  }

  public async init(): Promise<void> {
    installGlobalTouchDefense();
    registerPointerResetHook(() => this.resetAllActiveGestures());
    void registerOfflineServiceWorker();

    this.syncOnlineStatusUI();
    window.addEventListener('online', () => {
      this.syncOnlineStatusUI();
      if (this.galleryModalEl.classList.contains('is-open')) {
        void this.renderGalleryModal();
      }
    });
    window.addEventListener('offline', () => {
      this.syncOnlineStatusUI();
      this.showToast('已切換為離線模式，相簿與已快取拼圖皆可遊玩');
      if (this.galleryModalEl.classList.contains('is-open')) {
        void this.renderGalleryModal();
      }
    });

    // Restore user preferences
    const prefs = loadPrefs();
    if (typeof prefs.showGuide === 'boolean') {
      this.showGuide = prefs.showGuide;
    }
    if (typeof prefs.muted === 'boolean') {
      soundEngine.setMuted(prefs.muted);
    }
    if (prefs.lastDifficultyId) {
      const foundDiff = DIFFICULTIES.find((d) => d.id === prefs.lastDifficultyId);
      if (foundDiff) this.currentDifficulty = foundDiff;
    }

    // Resolve initial puzzle (supports offline restoration of IndexedDB saved photos!)
    const initialPuzzle = await this.resolveInitialPuzzle(prefs.lastPuzzleId);

    this.boardRenderer.setShowGuide(this.showGuide);
    this.syncToolbarButtons();
    this.bindControls();
    this.bindGlobalPointerEvents();
    this.bindSwipeSwitching();

    this.setView('table', { silent: true });

    await this.loadPuzzle(initialPuzzle, this.currentDifficulty, true);

    // Read-only state inspector for automated verification
    (window as unknown as Record<string, unknown>).__PUZZLE_DEBUG__ = {
      getState: () => ({
        view: this.view,
        puzzleId: this.currentPuzzle.id,
        isCustomPhoto: Boolean(this.currentPuzzle.isCustom),
        difficultyId: this.currentDifficulty.id,
        totalPieces: this.session?.pieces.length ?? 0,
        placedCount: this.session?.pieces.filter((p) => p.placed).length ?? 0,
        clusters: this.session?.clusters ?? [],
        filterState: this.tableView.getFilterState(),
        magnifierOpen: this.magnifier.isOpen(),
        magnifierPieceId: this.magnifier.getActivePieceId(),
        dragPhase: this.interaction?.phase ?? null,
        dragVisualCenter: this.dragOverlay.getVisualCenter(),
        inSnapZone: this.interaction?.inSnapZone ?? false,
        boardMetrics: this.boardRenderer.getMetrics(),
      }),
      getPieceTargetCenter: (pieceId: number) => {
        const piece = this.session?.pieces.find((p) => p.id === pieceId);
        if (!piece) return null;
        return this.boardRenderer.getPieceTargetViewportCenter(piece);
      },
      getPiecesMeta: () =>
        this.session?.pieces.map((p) => ({
          id: p.id,
          row: p.row,
          col: p.col,
          isEdge: p.isEdge,
          isCorner: p.isCorner,
          placed: p.placed,
          clusterId: p.clusterId,
        })) ?? [],
    };
  }

  private storedPhotoToDefinition(record: StoredPhotoRecord): {
    def: PuzzleDefinition;
    objectUrl: string;
  } {
    const objectUrl = URL.createObjectURL(record.imageBlob);
    return {
      objectUrl,
      def: {
        id: record.id,
        title: record.title,
        subtitle: `相簿底圖 · ${formatBytes(record.byteSize)}`,
        imageUrl: objectUrl,
        accentColor: '#C57B27',
        isCustom: true,
      },
    };
  }

  private async resolveInitialPuzzle(lastPuzzleId?: string): Promise<PuzzleDefinition> {
    if (lastPuzzleId?.startsWith('photo-')) {
      const record = await getStoredPhoto(lastPuzzleId);
      if (record) {
        const { def, objectUrl } = this.storedPhotoToDefinition(record);
        this.replaceActivePhotoObjectUrl(objectUrl);
        return def;
      }
    }

    if (lastPuzzleId) {
      const builtin = BUILTIN_PUZZLES.find((p) => p.id === lastPuzzleId);
      if (builtin) {
        if (navigator.onLine !== false || (await isUrlCached(builtin.imageUrl))) {
          return builtin;
        }
      }
    }

    // If offline and default built-in isn't cached yet, gracefully prefer a locally stored photo or cached artwork
    if (navigator.onLine === false) {
      const photos = await listStoredPhotos();
      if (photos.length > 0) {
        const { def, objectUrl } = this.storedPhotoToDefinition(photos[0]);
        this.replaceActivePhotoObjectUrl(objectUrl);
        return def;
      }
      for (const b of BUILTIN_PUZZLES) {
        if (await isUrlCached(b.imageUrl)) return b;
      }
    }

    return BUILTIN_PUZZLES.find((p) => p.id === DEFAULT_PUZZLE_ID) ?? BUILTIN_PUZZLES[0];
  }

  private replaceActivePhotoObjectUrl(nextUrl: string | null): void {
    if (this.activePhotoObjectUrl && this.activePhotoObjectUrl !== nextUrl) {
      URL.revokeObjectURL(this.activePhotoObjectUrl);
    }
    this.activePhotoObjectUrl = nextUrl;
  }

  private revokeGalleryThumbUrls(): void {
    for (const u of this.galleryThumbUrls) {
      URL.revokeObjectURL(u);
    }
    this.galleryThumbUrls = [];
  }

  private syncOnlineStatusUI(): void {
    const isOffline = navigator.onLine === false;
    this.offlinePillEl.hidden = !isOffline;
    this.offlineStatusBadgeEl.textContent = isOffline ? '離線模式中' : '離線就緒';
    this.offlineStatusBadgeEl.classList.toggle('is-offline', isOffline);
  }

  private bindControls(): void {
    window.addEventListener(
      'pointerdown',
      () => {
        soundEngine.unlock();
      },
      { passive: true }
    );

    bindInstantButton(this.dockBoardBtn, () => {
      this.setView('board');
    });

    bindInstantButton(this.dockTableBtn, () => {
      this.setView('table');
    });

    bindInstantButton(this.pipCardEl, () => {
      if (!this.interaction) {
        this.setView('board');
      }
    });

    bindInstantButton(this.guideBtn, () => {
      this.showGuide = !this.showGuide;
      this.boardRenderer.setShowGuide(this.showGuide);
      savePrefs({ showGuide: this.showGuide });
      this.syncToolbarButtons();
      soundEngine.playSwitch();
      this.showToast(this.showGuide ? '已顯示底圖參考線' : '已隱藏底圖參考線');
    });

    bindInstantButton(this.soundBtn, () => {
      const nextMuted = !soundEngine.isMuted();
      soundEngine.setMuted(nextMuted);
      savePrefs({ muted: nextMuted });
      this.syncToolbarButtons();
      if (!nextMuted) {
        soundEngine.unlock();
        soundEngine.playSwitch();
      }
      this.showToast(nextMuted ? '音效已靜音' : '音效已開啟');
    });

    bindInstantButton(this.galleryBtn, () => {
      this.openGalleryModal();
    });

    this.mustGet('#gallery-close-btn').addEventListener('click', () => {
      this.closeGalleryModal();
    });

    this.galleryModalEl.addEventListener('click', (e) => {
      if (e.target === this.galleryModalEl) {
        this.closeGalleryModal();
      }
    });

    this.mustGet('#restart-puzzle-btn').addEventListener('click', () => {
      this.closeGalleryModal();
      clearProgress(this.currentPuzzle.id, this.currentDifficulty.id);
      void this.loadPuzzle(this.currentPuzzle, this.currentDifficulty, false);
      this.showToast('已重新洗牌開始');
    });

    // Phone photo library upload -> auto 3:4 center-crop, WebP/JPEG compress, IndexedDB persist with LRU quota
    this.customPhotoInput.addEventListener('change', () => {
      const file = this.customPhotoInput.files?.[0];
      this.customPhotoInput.value = '';
      if (!file) return;
      void this.handlePhotoUpload(file);
    });

    this.clearPhotosBtn.addEventListener('click', () => {
      void this.handleClearAllPhotos();
    });

    this.clearCacheBtn.addEventListener('click', () => {
      void this.handleClearOfflineCaches();
    });

    this.mustGet('#victory-next-btn').addEventListener('click', () => {
      this.closeVictoryModal();
      void this.playNextAvailablePuzzle();
    });

    this.mustGet('#victory-replay-btn').addEventListener('click', () => {
      this.closeVictoryModal();
      clearProgress(this.currentPuzzle.id, this.currentDifficulty.id);
      void this.loadPuzzle(this.currentPuzzle, this.currentDifficulty, false);
    });

    this.mustGet('#victory-close-btn').addEventListener('click', () => {
      this.closeVictoryModal();
    });
  }

  private async handlePhotoUpload(file: File): Promise<void> {
    if (this.isLoading) return;
    this.closeGalleryModal();
    this.setLoading(true, '正在壓縮相簿圖片並建立離線底圖…');

    try {
      const { record, evicted } = await saveUploadedPhoto(file);
      const { def, objectUrl } = this.storedPhotoToDefinition(record);
      this.replaceActivePhotoObjectUrl(objectUrl);

      this.setLoading(false);
      await this.loadPuzzle(def, this.currentDifficulty, false);

      const sizeText = formatBytes(record.byteSize);
      if (evicted.length > 0) {
        this.showToast(
          `已存入相簿底圖（${sizeText}），並自動清理 ${evicted.length} 張最久未玩圖片`
        );
      } else {
        this.showToast(`已存入相簿底圖（${sizeText}，離線可玩）`);
      }
    } catch (err) {
      console.error(err);
      this.setLoading(false);
      const msg = err instanceof Error ? err.message : '無法處理所選圖片';
      this.showToast(msg);
    }
  }

  private async handleDeleteStoredPhoto(photoId: string): Promise<void> {
    await deleteStoredPhoto(photoId);

    if (this.currentPuzzle.id === photoId) {
      this.replaceActivePhotoObjectUrl(null);
      const fallback = await this.resolveInitialPuzzle(undefined);
      await this.loadPuzzle(fallback, this.currentDifficulty, true);
    }

    await this.renderGalleryModal();
    this.showToast('已刪除該張相簿底圖與進度');
  }

  private async handleClearAllPhotos(): Promise<void> {
    const removed = await clearAllStoredPhotos();
    if (removed === 0) {
      this.showToast('目前沒有已儲存的相簿圖片');
      return;
    }

    if (this.currentPuzzle.isCustom) {
      this.replaceActivePhotoObjectUrl(null);
      const fallback = await this.resolveInitialPuzzle(undefined);
      await this.loadPuzzle(fallback, this.currentDifficulty, true);
    }

    await this.renderGalleryModal();
    this.showToast(`已清空 ${removed} 張相簿圖片與進度`);
  }

  private async handleClearOfflineCaches(): Promise<void> {
    const res = await clearOfflineCaches({ includeAppShell: true });

    if (res.preservedShellBecauseOffline) {
      this.showToast('已清除內建圖快取（離線中保留程式本體）');
    } else if (navigator.onLine !== false) {
      // Re-register SW right away so offline readiness stays fresh
      await registerOfflineServiceWorker();
      this.showToast(
        res.clearedCount > 0 ? '已清除離線快取並重新同步' : '目前沒有可清除的快取'
      );
    } else {
      this.showToast('已清除暫存快取');
    }

    await this.renderGalleryModal();
  }

  private async playNextAvailablePuzzle(): Promise<void> {
    if (navigator.onLine === false) {
      const photos = await listStoredPhotos();
      const otherPhoto = photos.find((p) => p.id !== this.currentPuzzle.id);
      if (otherPhoto) {
        const { def, objectUrl } = this.storedPhotoToDefinition(otherPhoto);
        this.replaceActivePhotoObjectUrl(objectUrl);
        await this.loadPuzzle(def, this.currentDifficulty, true);
        return;
      }
      for (const b of BUILTIN_PUZZLES) {
        if (b.id !== this.currentPuzzle.id && (await isUrlCached(b.imageUrl))) {
          this.replaceActivePhotoObjectUrl(null);
          await this.loadPuzzle(b, this.currentDifficulty, true);
          return;
        }
      }
      this.openGalleryModal();
      return;
    }

    const idx = BUILTIN_PUZZLES.findIndex((p) => p.id === this.currentPuzzle.id);
    const nextPuzzle = BUILTIN_PUZZLES[(idx + 1) % BUILTIN_PUZZLES.length];
    this.replaceActivePhotoObjectUrl(null);
    await this.loadPuzzle(nextPuzzle, this.currentDifficulty, true);
  }

  private bindGlobalPointerEvents(): void {
    window.addEventListener('pointermove', (e: PointerEvent) => {
      this.handleGlobalPointerMove(e);
    });
    window.addEventListener('pointerup', (e: PointerEvent) => {
      this.handleGlobalPointerEnd(e, false);
    });
    window.addEventListener('pointercancel', (e: PointerEvent) => {
      this.handleGlobalPointerEnd(e, true);
    });
    this.appEl.addEventListener('lostpointercapture', (e: PointerEvent) => {
      if (this.interaction && e.pointerId === this.interaction.pointerId) {
        this.handleGlobalPointerEnd(e, true);
      }
    });
  }

  private bindSwipeSwitching(): void {
    const startSwipe = (e: PointerEvent) => {
      if (this.interaction || this.swipe) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (this.isModalOpen()) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.piece-slot, #color-tabs, #edge-filter-btn, button')) {
        return;
      }
      this.swipe = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startTime: performance.now(),
      };
    };

    const endSwipe = (e: PointerEvent, cancelled: boolean) => {
      if (!this.swipe || e.pointerId !== this.swipe.pointerId) return;
      const s = this.swipe;
      this.swipe = null;
      if (cancelled || this.interaction) return;

      const dt = performance.now() - s.startTime;
      const dx = e.clientX - s.startX;
      const dy = e.clientY - s.startY;
      if (dt < 500 && Math.abs(dx) >= 58 && Math.abs(dx) > Math.abs(dy) * 1.45) {
        if (dx < 0 && this.view === 'board') {
          this.setView('table');
        } else if (dx > 0 && this.view === 'table') {
          this.setView('board');
        }
      }
    };

    this.stageEl.addEventListener('pointerdown', startSwipe);
    window.addEventListener('pointerup', (e) => endSwipe(e, false));
    window.addEventListener('pointercancel', (e) => endSwipe(e, true));
  }

  private handlePiecePointerDown(
    piece: PuzzlePiece,
    slotEl: HTMLElement,
    e: PointerEvent
  ): void {
    if (!this.session || piece.placed) return;
    if (this.interaction) return;

    soundEngine.unlock();
    this.swipe = null;

    try {
      this.appEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer
    }

    const interaction: ActivePieceInteraction = {
      pointerId: e.pointerId,
      pointerType: e.pointerType || 'mouse',
      piece,
      slotEl,
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY,
      phase: 'pending',
      longPressTimer: null,
      edgeDwellTimer: null,
      inSnapZone: false,
    };

    interaction.longPressTimer = window.setTimeout(() => {
      if (
        !this.interaction ||
        this.interaction.pointerId !== interaction.pointerId ||
        this.interaction.phase !== 'pending' ||
        !this.session
      ) {
        return;
      }
      this.interaction.phase = 'magnifying';
      this.interaction.longPressTimer = null;
      this.magnifier.show(
        this.session,
        interaction.piece,
        this.interaction.curX,
        this.interaction.curY
      );
      navigator.vibrate?.(8);
    }, LONG_PRESS_MS);

    this.interaction = interaction;
  }

  private handleGlobalPointerMove(e: PointerEvent): void {
    const act = this.interaction;
    if (!act || e.pointerId !== act.pointerId || !this.session) return;

    act.curX = e.clientX;
    act.curY = e.clientY;

    const moveDist = Math.hypot(act.curX - act.startX, act.curY - act.startY);

    if (act.phase === 'pending' || act.phase === 'magnifying') {
      if (moveDist >= DRAG_THRESHOLD_PX) {
        this.clearInteractionTimers(act);
        this.magnifier.hide();
        this.beginPieceDrag(act);
        if (this.view === 'table') {
          this.checkAutoSwitchToBoard(act, moveDist);
        }
      }
      return;
    }

    if (act.phase === 'dragging') {
      this.dragOverlay.updateDragPointer(act.curX, act.curY);

      if (this.view === 'table') {
        this.checkAutoSwitchToBoard(act, moveDist);
      } else {
        this.updateMagneticSnapPreview(act);
      }
    }
  }

  private beginPieceDrag(act: ActivePieceInteraction): void {
    act.phase = 'dragging';
    const slotInfo = this.tableView.getSlotCenterAndCellSize(act.piece.id);
    const boardMetrics = this.boardRenderer.getMetrics();
    const startCellW = slotInfo ? slotInfo.cellW * 1.06 : boardMetrics.cellW;
    const startCellH = slotInfo ? slotInfo.cellH * 1.06 : boardMetrics.cellH;
    const useTouchOffset =
      act.pointerType === 'touch' || act.pointerType === 'pen';

    this.tableView.setDraggingPieceId(act.piece.id);
    this.dragOverlay.startDrag({
      piece: act.piece,
      pointerX: act.curX,
      pointerY: act.curY,
      useTouchOffset,
      startCellW,
      startCellH,
      targetCellW: this.view === 'board' ? boardMetrics.cellW : startCellW,
      targetCellH: this.view === 'board' ? boardMetrics.cellH : startCellH,
    });
    soundEngine.playPick();
  }

  private checkAutoSwitchToBoard(
    act: ActivePieceInteraction,
    moveDist: number
  ): void {
    if (moveDist >= AUTO_SWITCH_DISTANCE_PX) {
      this.triggerAutoSwitchToBoard(act);
      return;
    }

    const tableRect = this.tableViewEl.getBoundingClientRect();
    const pipRect = this.pipCardEl.getBoundingClientRect();
    const nearEdge =
      act.curX <= tableRect.left + EDGE_ZONE_PX ||
      act.curX >= tableRect.right - EDGE_ZONE_PX ||
      act.curY <= tableRect.top + EDGE_ZONE_PX + 54 ||
      act.curY >= tableRect.bottom - EDGE_ZONE_PX;
    const overPip =
      act.curX >= pipRect.left - 12 &&
      act.curX <= pipRect.right + 12 &&
      act.curY >= pipRect.top - 12 &&
      act.curY <= pipRect.bottom + 12;

    if (nearEdge || overPip) {
      this.pipCardEl.classList.add('is-dwell-active');
      if (act.edgeDwellTimer === null) {
        act.edgeDwellTimer = window.setTimeout(() => {
          if (
            this.interaction &&
            this.interaction.pointerId === act.pointerId &&
            this.interaction.phase === 'dragging' &&
            this.view === 'table'
          ) {
            this.triggerAutoSwitchToBoard(this.interaction);
          }
        }, EDGE_DWELL_MS);
      }
    } else {
      this.pipCardEl.classList.remove('is-dwell-active');
      if (act.edgeDwellTimer !== null) {
        clearTimeout(act.edgeDwellTimer);
        act.edgeDwellTimer = null;
      }
    }
  }

  private triggerAutoSwitchToBoard(act: ActivePieceInteraction): void {
    if (act.edgeDwellTimer !== null) {
      clearTimeout(act.edgeDwellTimer);
      act.edgeDwellTimer = null;
    }
    this.pipCardEl.classList.remove('is-dwell-active');

    this.setView('board', { silent: false });
    const metrics = this.boardRenderer.getMetrics();
    this.dragOverlay.setDragTargetCellSize(metrics.cellW, metrics.cellH);
    this.updateMagneticSnapPreview(act);
  }

  private updateMagneticSnapPreview(act: ActivePieceInteraction): void {
    const visualCenter = this.dragOverlay.getVisualCenter();
    if (!visualCenter) return;

    const targetCenter = this.boardRenderer.getPieceTargetViewportCenter(act.piece);
    const snapRadius = this.boardRenderer.getMetrics().cellW * SNAP_RADIUS_RATIO;
    const dist = Math.hypot(
      visualCenter.x - targetCenter.x,
      visualCenter.y - targetCenter.y
    );

    const inSnapZone = dist <= snapRadius;
    act.inSnapZone = inSnapZone;
    this.boardRenderer.setHighlightPiece(inSnapZone ? act.piece : null);
    this.dragOverlay.setInSnapZone(inSnapZone);
  }

  private handleGlobalPointerEnd(e: PointerEvent, cancelled: boolean): void {
    const act = this.interaction;
    if (!act || e.pointerId !== act.pointerId) return;

    this.clearInteractionTimers(act);
    this.pipCardEl.classList.remove('is-dwell-active');
    this.interaction = null;

    try {
      if (this.appEl.hasPointerCapture(e.pointerId)) {
        this.appEl.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (act.phase === 'pending') {
      return;
    }

    if (act.phase === 'magnifying') {
      this.magnifier.hide();
      return;
    }

    const currentVisual = this.dragOverlay.getCurrentVisualMetrics();
    this.boardRenderer.setHighlightPiece(null);
    this.dragOverlay.clearDrag();

    if (cancelled || !this.session || !currentVisual) {
      this.tableView.setDraggingPieceId(null);
      return;
    }

    const piece = act.piece;
    const boardMetrics = this.boardRenderer.getMetrics();
    const targetCenter = this.boardRenderer.getPieceTargetViewportCenter(piece);
    const snapRadius = boardMetrics.cellW * SNAP_RADIUS_RATIO;
    const dist = Math.hypot(
      currentVisual.x - targetCenter.x,
      currentVisual.y - targetCenter.y
    );

    if (this.view === 'board' && dist <= snapRadius) {
      this.dragOverlay.animateFlight({
        piece,
        fromX: currentVisual.x,
        fromY: currentVisual.y,
        toX: targetCenter.x,
        toY: targetCenter.y,
        fromCellW: currentVisual.cellW,
        fromCellH: currentVisual.cellH,
        toCellW: boardMetrics.cellW,
        toCellH: boardMetrics.cellH,
        duration: 175,
        onComplete: () => {
          this.commitPieceSnap(piece);
        },
      });
    } else {
      soundEngine.playReturn();
      let destX = currentVisual.x;
      let destY = currentVisual.y;
      let destCellW = currentVisual.cellW * 0.45;
      let destCellH = currentVisual.cellH * 0.45;
      let toAlpha = 0.25;

      if (this.view === 'table') {
        const slotInfo = this.tableView.getSlotCenterAndCellSize(piece.id);
        if (slotInfo) {
          destX = slotInfo.x;
          destY = slotInfo.y;
          destCellW = slotInfo.cellW;
          destCellH = slotInfo.cellH;
          toAlpha = 1;
        }
      } else {
        const dockRect = this.dockTableBtn.getBoundingClientRect();
        destX = dockRect.left + dockRect.width / 2;
        destY = dockRect.top + dockRect.height / 2;
      }

      this.dragOverlay.animateFlight({
        piece,
        fromX: currentVisual.x,
        fromY: currentVisual.y,
        toX: destX,
        toY: destY,
        fromCellW: currentVisual.cellW,
        fromCellH: currentVisual.cellH,
        toCellW: destCellW,
        toCellH: destCellH,
        fromAlpha: 1,
        toAlpha,
        duration: 195,
        onComplete: () => {
          this.tableView.setDraggingPieceId(null);
          if (this.view === 'board') {
            this.dockTableBtn.classList.remove('is-pulse');
            void this.dockTableBtn.offsetWidth;
            this.dockTableBtn.classList.add('is-pulse');
          }
        },
      });
    }
  }

  private commitPieceSnap(piece: PuzzlePiece): void {
    if (!this.session || piece.placed) return;
    piece.placed = true;

    this.boardRenderer.triggerSnapFeedback(piece.id);
    this.tableView.markPiecePlaced(piece.id);
    this.pipRenderer.render();
    this.updateProgressUI();
    this.persistProgress();

    soundEngine.playSnap();
    navigator.vibrate?.(15);

    const remaining = this.session.pieces.filter((p) => !p.placed).length;
    if (remaining === 0) {
      this.handlePuzzleCompleted();
    }
  }

  private handlePuzzleCompleted(): void {
    this.elapsedMs += Math.max(0, performance.now() - this.lastTickTime);
    this.lastTickTime = performance.now();
    this.persistProgress();

    soundEngine.playComplete();
    navigator.vibrate?.([18, 50, 28]);

    window.setTimeout(() => {
      this.openVictoryModal();
    }, 480);
  }

  private clearInteractionTimers(act: ActivePieceInteraction): void {
    if (act.longPressTimer !== null) {
      clearTimeout(act.longPressTimer);
      act.longPressTimer = null;
    }
    if (act.edgeDwellTimer !== null) {
      clearTimeout(act.edgeDwellTimer);
      act.edgeDwellTimer = null;
    }
  }

  private resetAllActiveGestures(): void {
    this.swipe = null;
    this.pipCardEl.classList.remove('is-dwell-active');
    this.magnifier.hide();
    this.boardRenderer.setHighlightPiece(null);
    if (this.interaction) {
      const act = this.interaction;
      this.clearInteractionTimers(act);
      this.interaction = null;
      this.dragOverlay.clearDrag();
      this.tableView.setDraggingPieceId(null);
    }
  }

  public setView(nextView: ViewMode, opts?: { silent?: boolean }): void {
    if (this.view === nextView && !opts?.silent) return;
    this.view = nextView;
    const isBoard = nextView === 'board';

    this.stageEl.dataset.view = nextView;
    this.boardViewEl.setAttribute('aria-hidden', String(!isBoard));
    this.tableViewEl.setAttribute('aria-hidden', String(isBoard));

    this.dockBoardBtn.classList.toggle('is-active', isBoard);
    this.dockBoardBtn.setAttribute('aria-selected', String(isBoard));
    this.dockTableBtn.classList.toggle('is-active', !isBoard);
    this.dockTableBtn.setAttribute('aria-selected', String(!isBoard));
    this.dockIndicatorEl.style.transform = isBoard
      ? 'translate3d(0%, 0, 0)'
      : 'translate3d(100%, 0, 0)';

    if (isBoard) {
      this.boardRenderer.resize();
      this.boardRenderer.renderNow();
    } else {
      this.pipRenderer.render();
    }

    if (!opts?.silent) {
      soundEngine.playSwitch();
    }
  }

  private setLoading(visible: boolean, text = '正在切割拼圖並分析色系…'): void {
    this.loadingTextEl.textContent = text;
    this.loadingEl.classList.toggle('is-visible', visible);
  }

  private async loadPuzzle(
    puzzle: PuzzleDefinition,
    difficulty: DifficultyOption,
    restoreSaved: boolean
  ): Promise<void> {
    if (this.isLoading) return;
    this.isLoading = true;
    this.resetAllActiveGestures();
    this.setLoading(true);

    try {
      const saved = restoreSaved
        ? loadProgress(puzzle.id, difficulty.id)
        : null;
      const placedIds = saved ? saved.placedIds : [];
      this.elapsedMs = saved ? saved.elapsedMs : 0;

      const nextSession = await createPuzzleSession(puzzle, difficulty, placedIds);
      if (this.session) {
        this.session.dispose();
      }
      this.session = nextSession;
      this.currentPuzzle = puzzle;
      this.currentDifficulty = difficulty;
      this.lastTickTime = performance.now();

      if (puzzle.isCustom && puzzle.id.startsWith('photo-')) {
        void touchStoredPhoto(puzzle.id);
      }

      savePrefs({
        lastPuzzleId: puzzle.id,
        lastDifficultyId: difficulty.id,
      });

      this.boardRenderer.setSession(nextSession);
      this.pipRenderer.setSession(nextSession);
      this.tableView.setSession(nextSession);
      this.headerTitleEl.textContent = puzzle.title;
      this.updateProgressUI();

      const remaining = nextSession.pieces.filter((p) => !p.placed).length;
      if (remaining === 0) {
        this.setView('board', { silent: true });
      }
    } catch (err) {
      console.error(err);
      this.showToast(
        navigator.onLine === false
          ? '目前離線且此圖片尚未快取，請改選「我的相簿」或已快取的作品'
          : '載入拼圖失敗，請重新嘗試'
      );
    } finally {
      this.isLoading = false;
      this.setLoading(false);
    }
  }

  private updateProgressUI(): void {
    if (!this.session) return;
    const total = this.session.pieces.length;
    const placed = this.session.pieces.filter((p) => p.placed).length;
    const remaining = total - placed;

    this.headerProgressEl.textContent = `${placed} / ${total}`;
    this.pipCountEl.textContent = `${placed}/${total}`;
    this.dockTableCountEl.textContent = String(remaining);
    this.dockTableCountEl.classList.toggle('is-zero', remaining === 0);
  }

  private persistProgress(): void {
    if (!this.session) return;
    const now = performance.now();
    this.elapsedMs += Math.max(0, Math.min(60000, now - this.lastTickTime));
    this.lastTickTime = now;

    if (this.currentPuzzle.isCustom && this.currentPuzzle.id.startsWith('photo-')) {
      void touchStoredPhoto(this.currentPuzzle.id);
    }

    saveProgress({
      puzzleId: this.currentPuzzle.id,
      difficultyId: this.currentDifficulty.id,
      placedIds: this.session.pieces.filter((p) => p.placed).map((p) => p.id),
      elapsedMs: Math.round(this.elapsedMs),
      updatedAt: Date.now(),
    });
  }

  private syncToolbarButtons(): void {
    this.guideBtn.classList.toggle('is-active', this.showGuide);
    this.guideBtn.setAttribute('aria-pressed', String(this.showGuide));
    const muted = soundEngine.isMuted();
    this.soundBtn.classList.toggle('is-muted', muted);
    this.soundBtn.setAttribute('aria-pressed', String(!muted));
  }

  private isModalOpen(): boolean {
    return (
      this.galleryModalEl.classList.contains('is-open') ||
      this.victoryModalEl.classList.contains('is-open')
    );
  }

  private openGalleryModal(): void {
    triggerAllPointerResets();
    void this.renderGalleryModal();
    this.galleryModalEl.classList.add('is-open');
    this.galleryModalEl.setAttribute('aria-hidden', 'false');
  }

  private closeGalleryModal(): void {
    this.galleryModalEl.classList.remove('is-open');
    this.galleryModalEl.setAttribute('aria-hidden', 'true');
    this.revokeGalleryThumbUrls();
  }

  private openVictoryModal(): void {
    triggerAllPointerResets();
    if (!this.session) return;
    this.victoryThumbEl.src = this.currentPuzzle.imageUrl;
    const totalSec = Math.max(1, Math.round(this.elapsedMs / 1000));
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    const timeStr = mins > 0 ? `${mins} 分 ${secs} 秒` : `${secs} 秒`;
    this.victoryStatsEl.textContent = `${this.currentPuzzle.title} · ${this.currentDifficulty.label} · 用時 ${timeStr}`;
    this.victoryModalEl.classList.add('is-open');
    this.victoryModalEl.setAttribute('aria-hidden', 'false');
  }

  private closeVictoryModal(): void {
    this.victoryModalEl.classList.remove('is-open');
    this.victoryModalEl.setAttribute('aria-hidden', 'true');
  }

  private async renderGalleryModal(): Promise<void> {
    this.syncOnlineStatusUI();
    this.revokeGalleryThumbUrls();

    // 1. Difficulty chips
    this.difficultyRowEl.innerHTML = '';
    for (const diff of DIFFICULTIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `diff-chip ${diff.id === this.currentDifficulty.id ? 'is-active' : ''}`;
      btn.textContent = `${diff.label} (${diff.cols}×${diff.rows})`;
      btn.addEventListener('click', () => {
        if (diff.id === this.currentDifficulty.id) return;
        this.currentDifficulty = diff;
        this.closeGalleryModal();
        void this.loadPuzzle(this.currentPuzzle, diff, true);
      });
      this.difficultyRowEl.appendChild(btn);
    }

    // 2. Stored "My Photos" library from IndexedDB
    const storedPhotos = await listStoredPhotos();
    this.myPhotosQuotaPillEl.textContent = `${storedPhotos.length} / ${MAX_STORED_PHOTOS} 張`;
    this.myPhotosGridEl.innerHTML = '';
    this.myPhotosEmptyEl.hidden = storedPhotos.length > 0;

    for (const photo of storedPhotos) {
      const saved = loadProgress(photo.id, this.currentDifficulty.id);
      const placedCount = saved?.placedIds.length ?? 0;
      const total = this.currentDifficulty.total;
      const isSelected = photo.id === this.currentPuzzle.id;
      const thumbUrl = URL.createObjectURL(photo.thumbBlob);
      this.galleryThumbUrls.push(thumbUrl);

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
        const { def, objectUrl } = this.storedPhotoToDefinition(photo);
        this.replaceActivePhotoObjectUrl(objectUrl);
        this.closeGalleryModal();
        void this.loadPuzzle(def, this.currentDifficulty, true);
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
        void this.handleDeleteStoredPhoto(photo.id);
      });

      wrap.appendChild(card);
      wrap.appendChild(delBtn);
      this.myPhotosGridEl.appendChild(wrap);
    }

    // 3. Built-in gallery artworks (showing offline cache status without pre-fetching when offline)
    const isOffline = navigator.onLine === false;
    const cachedFlags = await Promise.all(
      BUILTIN_PUZZLES.map((p) => isUrlCached(p.imageUrl))
    );

    this.galleryGridEl.innerHTML = '';
    BUILTIN_PUZZLES.forEach((puzzle, idx) => {
      const saved = loadProgress(puzzle.id, this.currentDifficulty.id);
      const placedCount = saved?.placedIds.length ?? 0;
      const total = this.currentDifficulty.total;
      const isSelected = puzzle.id === this.currentPuzzle.id;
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
          this.showToast('目前離線且此作品尚未快取，請改選「我的相簿」或已快取的作品');
          return;
        }
        this.replaceActivePhotoObjectUrl(null);
        this.closeGalleryModal();
        void this.loadPuzzle(puzzle, this.currentDifficulty, true);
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

  private showToast(message: string): void {
    this.toastEl.textContent = message;
    this.toastEl.classList.add('is-visible');
    if (this.toastTimer !== null) {
      clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastEl.classList.remove('is-visible');
      this.toastTimer = null;
    }, 2200);
  }
}

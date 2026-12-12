import { soundEngine } from './core/audio';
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
  private guideBtn: HTMLButtonElement;
  private soundBtn: HTMLButtonElement;
  private galleryBtn: HTMLButtonElement;
  private galleryModalEl: HTMLElement;
  private galleryGridEl: HTMLElement;
  private difficultyRowEl: HTMLElement;
  private customPhotoInput: HTMLInputElement;
  private victoryModalEl: HTMLElement;
  private victoryThumbEl: HTMLImageElement;
  private victoryStatsEl: HTMLElement;
  private loadingEl: HTMLElement;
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
  private customObjectUrl: string | null = null;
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
    this.guideBtn = this.mustGet('#guide-btn');
    this.soundBtn = this.mustGet('#sound-btn');
    this.galleryBtn = this.mustGet('#gallery-btn');
    this.galleryModalEl = this.mustGet('#gallery-modal');
    this.galleryGridEl = this.mustGet('#gallery-grid');
    this.difficultyRowEl = this.mustGet('#difficulty-row');
    this.customPhotoInput = this.mustGet('#custom-photo-input');
    this.victoryModalEl = this.mustGet('#victory-modal');
    this.victoryThumbEl = this.mustGet('#victory-thumb');
    this.victoryStatsEl = this.mustGet('#victory-stats');
    this.loadingEl = this.mustGet('#loading-overlay');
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

    // Restore user preferences
    const prefs = loadPrefs();
    if (typeof prefs.showGuide === 'boolean') {
      this.showGuide = prefs.showGuide;
    }
    if (typeof prefs.muted === 'boolean') {
      soundEngine.setMuted(prefs.muted);
    }
    if (prefs.lastPuzzleId) {
      const found = BUILTIN_PUZZLES.find((p) => p.id === prefs.lastPuzzleId);
      if (found) this.currentPuzzle = found;
    }
    if (prefs.lastDifficultyId) {
      const foundDiff = DIFFICULTIES.find((d) => d.id === prefs.lastDifficultyId);
      if (foundDiff) this.currentDifficulty = foundDiff;
    }

    this.boardRenderer.setShowGuide(this.showGuide);
    this.syncToolbarButtons();
    this.bindControls();
    this.bindGlobalPointerEvents();
    this.bindSwipeSwitching();
    this.renderGalleryModal();

    // Start in Piece Table view or Board view? Start on Board View so player sees the puzzle frame & can switch right away, OR Piece Table?
    // Starting on Piece Table View with PiP immediately showcases the signature 2D spread + filter bar + drag-to-switch!
    this.setView('table', { silent: true });

    await this.loadPuzzle(this.currentPuzzle, this.currentDifficulty, true);

    // Expose a clean read-only state inspector on window for automated Playwright verification
    (window as unknown as Record<string, unknown>).__PUZZLE_DEBUG__ = {
      getState: () => ({
        view: this.view,
        puzzleId: this.currentPuzzle.id,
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

  private bindControls(): void {
    // Unlock audio cleanly on first pointerdown anywhere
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

    // Modal controls (standard click works cleanly inside scrollable modal)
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

    this.customPhotoInput.addEventListener('change', () => {
      const file = this.customPhotoInput.files?.[0];
      if (!file) return;
      if (this.customObjectUrl) {
        URL.revokeObjectURL(this.customObjectUrl);
      }
      this.customObjectUrl = URL.createObjectURL(file);
      const customDef: PuzzleDefinition = {
        id: `custom-${Date.now()}`,
        title: '我的自選照片',
        subtitle: file.name.replace(/\.[^.]+$/, '').slice(0, 18) || '自訂拼圖',
        imageUrl: this.customObjectUrl,
        accentColor: '#C57B27',
        isCustom: true,
      };
      this.closeGalleryModal();
      void this.loadPuzzle(customDef, this.currentDifficulty, false);
      this.customPhotoInput.value = '';
    });

    this.mustGet('#victory-next-btn').addEventListener('click', () => {
      this.closeVictoryModal();
      const idx = BUILTIN_PUZZLES.findIndex((p) => p.id === this.currentPuzzle.id);
      const nextPuzzle = BUILTIN_PUZZLES[(idx + 1) % BUILTIN_PUZZLES.length];
      void this.loadPuzzle(nextPuzzle, this.currentDifficulty, true);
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
    // Ignore secondary pointers while a piece gesture is already active
    if (this.interaction) return;

    soundEngine.unlock();
    this.swipe = null;

    try {
      this.appEl.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events where pointerId isn't active in the browser engine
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

    // Start 270ms Long-Press Magnifier timer (spec: 250-300ms)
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
        // Immediately dismiss magnifier (if open) and seamlessly begin dragging
        this.clearInteractionTimers(act);
        this.magnifier.hide();
        this.beginPieceDrag(act);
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
    // Condition 1: Dragged away from original slot beyond threshold
    if (moveDist >= AUTO_SWITCH_DISTANCE_PX) {
      this.triggerAutoSwitchToBoard(act);
      return;
    }

    // Condition 2: Hovering near screen edge or over corner PiP for ~250ms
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
    // Smoothly scale piece from Piece Table size to exact Board cell size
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
      // Short tap on a piece without dragging: no-op (keep UX calm & predictable)
      return;
    }

    if (act.phase === 'magnifying') {
      this.magnifier.hide();
      return;
    }

    // Phase === 'dragging'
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
    // Always judge snap using the offset visual center!
    const dist = Math.hypot(
      currentVisual.x - targetCenter.x,
      currentVisual.y - targetCenter.y
    );

    if (this.view === 'board' && dist <= snapRadius) {
      // Smooth ease-out magnetic snap into exact target cell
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
      // Outside snap range: smoothly return piece to Piece Table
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
            // Subtle dock bounce cue indicating the piece returned to Piece Table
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

  private async loadPuzzle(
    puzzle: PuzzleDefinition,
    difficulty: DifficultyOption,
    restoreSaved: boolean
  ): Promise<void> {
    if (this.isLoading) return;
    this.isLoading = true;
    this.resetAllActiveGestures();
    this.loadingEl.classList.add('is-visible');

    try {
      const saved =
        restoreSaved && !puzzle.isCustom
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

      if (!puzzle.isCustom) {
        savePrefs({
          lastPuzzleId: puzzle.id,
          lastDifficultyId: difficulty.id,
        });
      }

      this.boardRenderer.setSession(nextSession);
      this.pipRenderer.setSession(nextSession);
      this.tableView.setSession(nextSession);
      this.headerTitleEl.textContent = puzzle.title;
      this.updateProgressUI();
      this.renderGalleryModal();

      // If loaded puzzle is already 100% done, show Board View; otherwise Piece Table View
      const remaining = nextSession.pieces.filter((p) => !p.placed).length;
      if (remaining === 0) {
        this.setView('board', { silent: true });
      }
    } catch (err) {
      console.error(err);
      this.showToast('載入拼圖失敗，請重新嘗試');
    } finally {
      this.isLoading = false;
      this.loadingEl.classList.remove('is-visible');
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
    if (!this.session || this.currentPuzzle.isCustom) return;
    const now = performance.now();
    this.elapsedMs += Math.max(0, Math.min(60000, now - this.lastTickTime));
    this.lastTickTime = now;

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
    this.renderGalleryModal();
    this.galleryModalEl.classList.add('is-open');
    this.galleryModalEl.setAttribute('aria-hidden', 'false');
  }

  private closeGalleryModal(): void {
    this.galleryModalEl.classList.remove('is-open');
    this.galleryModalEl.setAttribute('aria-hidden', 'true');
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

  private renderGalleryModal(): void {
    // Difficulty chips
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

    // Built-in puzzle artwork cards
    this.galleryGridEl.innerHTML = '';
    for (const puzzle of BUILTIN_PUZZLES) {
      const saved = loadProgress(puzzle.id, this.currentDifficulty.id);
      const placedCount = saved?.placedIds.length ?? 0;
      const total = this.currentDifficulty.total;
      const isSelected = puzzle.id === this.currentPuzzle.id;

      const card = document.createElement('button');
      card.type = 'button';
      card.className = `artwork-card ${isSelected ? 'is-selected' : ''}`;
      card.innerHTML = `
        <div class="artwork-thumb-wrap">
          <img src="${puzzle.imageUrl}" alt="${puzzle.title}" loading="lazy" />
          ${
            placedCount > 0
              ? `<span class="artwork-progress-badge">${
                  placedCount >= total ? '已完成' : `${placedCount}/${total}`
                }</span>`
              : ''
          }
        </div>
        <div class="artwork-meta">
          <strong>${puzzle.title}</strong>
          <span>${puzzle.subtitle}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        this.closeGalleryModal();
        void this.loadPuzzle(puzzle, this.currentDifficulty, true);
      });
      this.galleryGridEl.appendChild(card);
    }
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
    }, 1800);
  }
}

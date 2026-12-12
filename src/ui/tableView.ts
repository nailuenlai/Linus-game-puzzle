import { bindInstantButton } from '../core/touchDefense';
import type { PuzzleSession } from '../core/puzzleEngine';
import type { PuzzlePiece } from '../core/types';

export interface TableViewCallbacks {
  onPiecePointerDown: (
    piece: PuzzlePiece,
    slotEl: HTMLElement,
    e: PointerEvent
  ) => void;
  onFilterChanged: () => void;
}

/**
 * Manages the 2D spread Piece Table View with Edge Filter ("只看邊框")
 * and dynamic K-means Color Tabs ("全部" + 3-4 color dots, supporting intersection filtering).
 */
export class TableView {
  private gridEl: HTMLElement;
  private emptyEl: HTMLElement;
  private edgeBtnEl: HTMLButtonElement;
  private edgeCountEl: HTMLElement;
  private colorTabsEl: HTMLElement;
  private callbacks: TableViewCallbacks;

  private session: PuzzleSession | null = null;
  private edgeOnly = false;
  private selectedClusterId: number | null = null; // null = 全部
  private hiddenPieceId: number | null = null;
  private slotElements = new Map<number, HTMLElement>();
  private cleanupTabButtons: Array<() => void> = [];

  constructor(opts: {
    gridEl: HTMLElement;
    emptyEl: HTMLElement;
    resetFilterBtnEl: HTMLButtonElement;
    edgeBtnEl: HTMLButtonElement;
    edgeCountEl: HTMLElement;
    colorTabsEl: HTMLElement;
    callbacks: TableViewCallbacks;
  }) {
    this.gridEl = opts.gridEl;
    this.emptyEl = opts.emptyEl;
    this.edgeBtnEl = opts.edgeBtnEl;
    this.edgeCountEl = opts.edgeCountEl;
    this.colorTabsEl = opts.colorTabsEl;
    this.callbacks = opts.callbacks;

    bindInstantButton(this.edgeBtnEl, () => {
      this.edgeOnly = !this.edgeOnly;
      this.syncFilterUI();
      this.renderFilteredGrid(true);
      this.callbacks.onFilterChanged();
    });

    bindInstantButton(opts.resetFilterBtnEl, () => {
      this.resetFilters();
    });
  }

  public setSession(session: PuzzleSession): void {
    this.session = session;
    this.edgeOnly = false;
    this.selectedClusterId = null;
    this.hiddenPieceId = null;

    this.buildColorTabs();
    this.buildPieceSlots();
    this.syncFilterUI();
    this.renderFilteredGrid(false);
  }

  public resetFilters(): void {
    this.edgeOnly = false;
    this.selectedClusterId = null;
    this.syncFilterUI();
    this.renderFilteredGrid(true);
    this.callbacks.onFilterChanged();
  }

  public getFilterState(): { edgeOnly: boolean; selectedClusterId: number | null } {
    return {
      edgeOnly: this.edgeOnly,
      selectedClusterId: this.selectedClusterId,
    };
  }

  public setDraggingPieceId(pieceId: number | null): void {
    if (this.hiddenPieceId === pieceId) return;
    if (this.hiddenPieceId !== null) {
      const prev = this.slotElements.get(this.hiddenPieceId);
      prev?.classList.remove('is-lifted');
    }
    this.hiddenPieceId = pieceId;
    if (pieceId !== null) {
      const next = this.slotElements.get(pieceId);
      next?.classList.add('is-lifted');
    }
  }

  public markPiecePlaced(pieceId: number): void {
    const slot = this.slotElements.get(pieceId);
    if (slot) {
      slot.remove();
      this.slotElements.delete(pieceId);
    }
    if (this.hiddenPieceId === pieceId) {
      this.hiddenPieceId = null;
    }
    this.syncFilterUI();
    this.updateEmptyState();
  }

  public getSlotCenterAndCellSize(pieceId: number): {
    x: number;
    y: number;
    cellW: number;
    cellH: number;
  } | null {
    const slot = this.slotElements.get(pieceId);
    const piece = this.session?.pieces.find((p) => p.id === pieceId);
    if (!slot || !piece) return null;

    const canvas = slot.querySelector('canvas');
    const rect = (canvas ?? slot).getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;

    const cellRatioW = piece.spriteCellW / piece.sprite.width;
    const cellRatioH = piece.spriteCellH / piece.sprite.height;
    return {
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
      cellW: rect.width * cellRatioW,
      cellH: rect.height * cellRatioH,
    };
  }

  private buildColorTabs(): void {
    for (const dispose of this.cleanupTabButtons) dispose();
    this.cleanupTabButtons = [];
    this.colorTabsEl.innerHTML = '';

    const session = this.session;
    if (!session) return;

    // "全部" tab
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.id = 'color-tab-all';
    allBtn.className = 'color-tab color-tab-all is-active';
    allBtn.dataset.clusterId = 'all';
    allBtn.setAttribute('aria-pressed', 'true');
    allBtn.innerHTML = `<span>全部</span><span class="tab-count" data-count-all></span>`;
    this.cleanupTabButtons.push(
      bindInstantButton(allBtn, () => {
        if (this.selectedClusterId === null) return;
        this.selectedClusterId = null;
        this.syncFilterUI();
        this.renderFilteredGrid(true);
        this.callbacks.onFilterChanged();
      })
    );
    this.colorTabsEl.appendChild(allBtn);

    // 3-4 Dynamic color dot tabs
    for (const cluster of session.clusters) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = `color-tab-${cluster.id}`;
      btn.className = 'color-tab color-tab-dot';
      btn.dataset.clusterId = String(cluster.id);
      btn.setAttribute('aria-label', `${cluster.name}色系碎片`);
      btn.setAttribute('title', cluster.name);
      btn.setAttribute('aria-pressed', 'false');
      btn.innerHTML = `
        <span class="color-swatch" style="background-color: ${cluster.hex}"></span>
        <span class="tab-count" data-count-cluster="${cluster.id}"></span>
      `;
      this.cleanupTabButtons.push(
        bindInstantButton(btn, () => {
          this.selectedClusterId =
            this.selectedClusterId === cluster.id ? null : cluster.id;
          this.syncFilterUI();
          this.renderFilteredGrid(true);
          this.callbacks.onFilterChanged();
        })
      );
      this.colorTabsEl.appendChild(btn);
    }
  }

  private buildPieceSlots(): void {
    this.gridEl.innerHTML = '';
    this.slotElements.clear();

    const session = this.session;
    if (!session) return;

    const unplaced = session.pieces
      .filter((p) => !p.placed)
      .sort((a, b) => a.tableOrder - b.tableOrder);

    const frag = document.createDocumentFragment();
    for (const piece of unplaced) {
      const slot = this.createSlotElement(piece);
      this.slotElements.set(piece.id, slot);
      frag.appendChild(slot);
    }
    this.gridEl.appendChild(frag);
  }

  private createSlotElement(piece: PuzzlePiece): HTMLElement {
    const slot = document.createElement('div');
    slot.className = 'piece-slot piece-interactive';
    slot.dataset.pieceId = String(piece.id);
    slot.dataset.edge = piece.isEdge ? 'true' : 'false';
    slot.dataset.clusterId = String(piece.clusterId);
    slot.setAttribute('role', 'button');
    slot.setAttribute('tabindex', '0');
    slot.setAttribute(
      'aria-label',
      piece.isCorner
        ? '角落拼圖碎片'
        : piece.isEdge
          ? '邊框拼圖碎片'
          : '內部拼圖碎片'
    );

    const thumb = document.createElement('canvas');
    thumb.className = 'piece-thumb';
    thumb.width = piece.sprite.width;
    thumb.height = piece.sprite.height;
    const tctx = thumb.getContext('2d');
    if (tctx) {
      tctx.drawImage(piece.sprite, 0, 0);
    }

    slot.appendChild(thumb);

    // Block native double-tap/context menu on piece slots while letting Pointer Events drive magnifier & drag
    slot.addEventListener(
      'touchstart',
      (e) => {
        if (e.cancelable) e.preventDefault();
      },
      { passive: false }
    );
    slot.addEventListener(
      'dblclick',
      (e) => {
        if (e.cancelable) e.preventDefault();
      },
      { passive: false }
    );
    slot.addEventListener('pointerdown', (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.stopPropagation();
      this.callbacks.onPiecePointerDown(piece, slot, e);
    });

    return slot;
  }

  private matchesFilter(piece: PuzzlePiece): boolean {
    if (piece.placed) return false;
    if (this.edgeOnly && !piece.isEdge) return false;
    if (
      this.selectedClusterId !== null &&
      piece.clusterId !== this.selectedClusterId
    ) {
      return false;
    }
    return true;
  }

  private syncFilterUI(): void {
    const session = this.session;
    if (!session) return;

    const unplaced = session.pieces.filter((p) => !p.placed);
    const edgeRemaining = unplaced.filter((p) => p.isEdge).length;

    // Edge filter button state
    this.edgeBtnEl.classList.toggle('is-active', this.edgeOnly);
    this.edgeBtnEl.setAttribute('aria-pressed', String(this.edgeOnly));
    this.edgeCountEl.textContent = String(edgeRemaining);

    // Color tabs active state & live counts (respecting edgeOnly intersection!)
    const poolForColorCounts = this.edgeOnly
      ? unplaced.filter((p) => p.isEdge)
      : unplaced;

    const allBtn = this.colorTabsEl.querySelector<HTMLElement>('[data-cluster-id="all"]');
    if (allBtn) {
      const isAll = this.selectedClusterId === null;
      allBtn.classList.toggle('is-active', isAll);
      allBtn.setAttribute('aria-pressed', String(isAll));
      const countSpan = allBtn.querySelector('[data-count-all]');
      if (countSpan) countSpan.textContent = String(poolForColorCounts.length);
    }

    for (const cluster of session.clusters) {
      const btn = this.colorTabsEl.querySelector<HTMLElement>(
        `[data-cluster-id="${cluster.id}"]`
      );
      if (!btn) continue;
      const count = poolForColorCounts.filter((p) => p.clusterId === cluster.id).length;
      const active = this.selectedClusterId === cluster.id;
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('is-empty', count === 0 && !active);
      btn.setAttribute('aria-pressed', String(active));
      const countSpan = btn.querySelector(`[data-count-cluster="${cluster.id}"]`);
      if (countSpan) countSpan.textContent = String(count);
    }
  }

  private renderFilteredGrid(animate: boolean): void {
    const session = this.session;
    if (!session) return;

    if (animate) {
      this.gridEl.classList.remove('is-filtering');
      // Force quick reflow to restart smooth transition
      void this.gridEl.offsetWidth;
      this.gridEl.classList.add('is-filtering');
    }

    for (const piece of session.pieces) {
      const slot = this.slotElements.get(piece.id);
      if (!slot) continue;
      const show = this.matchesFilter(piece);
      slot.classList.toggle('is-hidden', !show);
    }

    this.updateEmptyState();
  }

  private updateEmptyState(): void {
    const session = this.session;
    if (!session) return;

    const unplacedTotal = session.pieces.filter((p) => !p.placed).length;
    const visibleCount = session.pieces.filter((p) => this.matchesFilter(p)).length;
    const showEmpty = unplacedTotal > 0 && visibleCount === 0;
    this.emptyEl.classList.toggle('is-visible', showEmpty);
  }
}

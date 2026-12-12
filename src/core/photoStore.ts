import { clearAllProgressForPuzzle } from './storage';

export const PHOTO_DB_NAME = 'linus_puzzle_photos_v1';
export const PHOTO_STORE_NAME = 'photos';

/** Storage quota limits: max 8 photos, max 15 MB total */
export const MAX_STORED_PHOTOS = 8;
export const MAX_TOTAL_PHOTO_BYTES = 15 * 1024 * 1024;
export const TARGET_PORTRAIT_W = 900;
export const TARGET_PORTRAIT_H = 1200; // 3:4 portrait, max long side 1200px
export const THUMB_W = 240;
export const THUMB_H = 320;

export interface StoredPhotoRecord {
  id: string;
  title: string;
  createdAt: number;
  lastPlayedAt: number;
  mimeType: string;
  width: number;
  height: number;
  byteSize: number;
  imageBlob: Blob;
  thumbBlob: Blob;
}

export interface PhotoStorageStats {
  count: number;
  totalBytes: number;
  maxCount: number;
  maxBytes: number;
}

export interface SavePhotoResult {
  record: StoredPhotoRecord;
  evicted: Array<{ id: string; title: string }>;
}

/**
 * Pure LRU eviction planner (exported for unit testing).
 * Selects oldest-played records (excluding `protectedId`) until both count and byte budgets are satisfied.
 */
export function selectPhotosToEvict(
  records: ReadonlyArray<{ id: string; title: string; lastPlayedAt: number; byteSize: number }>,
  opts: {
    protectedId?: string;
    maxCount?: number;
    maxBytes?: number;
  } = {}
): Array<{ id: string; title: string }> {
  const maxCount = opts.maxCount ?? MAX_STORED_PHOTOS;
  const maxBytes = opts.maxBytes ?? MAX_TOTAL_PHOTO_BYTES;

  let count = records.length;
  let totalBytes = records.reduce((sum, r) => sum + r.byteSize, 0);

  if (count <= maxCount && totalBytes <= maxBytes) {
    return [];
  }

  const candidates = records
    .filter((r) => r.id !== opts.protectedId)
    .sort((a, b) => a.lastPlayedAt - b.lastPlayedAt);

  const evicted: Array<{ id: string; title: string }> = [];
  for (const item of candidates) {
    if (count <= maxCount && totalBytes <= maxBytes) break;
    evicted.push({ id: item.id, title: item.title });
    count -= 1;
    totalBytes -= item.byteSize;
  }

  return evicted;
}

function openPhotoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('此瀏覽器不支援本機圖片儲存（IndexedDB）'));
      return;
    }
    const req = indexedDB.open(PHOTO_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(PHOTO_STORE_NAME)) {
        const store = db.createObjectStore(PHOTO_STORE_NAME, { keyPath: 'id' });
        store.createIndex('lastPlayedAt', 'lastPlayedAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('開啟本機相簿資料庫失敗'));
  });
}

function txPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('資料庫操作失敗'));
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('資料庫寫入失敗'));
    tx.onabort = () => reject(tx.error ?? new Error('資料庫寫入中斷'));
  });
}

function canvasToCompressedBlob(
  canvas: HTMLCanvasElement,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    // Prefer WebP for best mobile byte efficiency; verify browser actually supports WebP encoding
    canvas.toBlob(
      (webpBlob) => {
        if (webpBlob && webpBlob.type === 'image/webp') {
          resolve(webpBlob);
          return;
        }
        canvas.toBlob(
          (jpegBlob) => {
            if (jpegBlob) {
              resolve(jpegBlob);
            } else {
              reject(new Error('無法壓縮圖片'));
            }
          },
          'image/jpeg',
          quality
        );
      },
      'image/webp',
      quality
    );
  });
}

async function decodeUploadedImage(
  file: Blob
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image',
      });
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fall back to HTMLImageElement if createImageBitmap options unsupported
    }
  }

  const objUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.decoding = 'async';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('無法讀取所選圖片，請改選 JPG / PNG / WebP 圖片'));
      el.src = objUrl;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => URL.revokeObjectURL(objUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objUrl);
    throw err;
  }
}

/**
 * Center-crops an uploaded phone photo to exact 3:4 portrait (up to 900x1200),
 * compresses to WebP/JPEG (~150-300KB), and generates a lightweight gallery thumbnail.
 */
async function compressPortraitPhoto(file: Blob): Promise<{
  imageBlob: Blob;
  thumbBlob: Blob;
  width: number;
  height: number;
  mimeType: string;
}> {
  const decoded = await decodeUploadedImage(file);
  const fullCanvas = document.createElement('canvas');
  const thumbCanvas = document.createElement('canvas');

  try {
    const targetRatio = TARGET_PORTRAIT_W / TARGET_PORTRAIT_H; // 0.75
    const srcRatio = decoded.width / decoded.height;

    let sx = 0;
    let sy = 0;
    let sw = decoded.width;
    let sh = decoded.height;

    if (srcRatio > targetRatio) {
      sw = decoded.height * targetRatio;
      sx = (decoded.width - sw) / 2;
    } else if (srcRatio < targetRatio) {
      sh = decoded.width / targetRatio;
      sy = (decoded.height - sh) / 2;
    }

    // Avoid upscaling tiny images beyond 1.5x while capping long side at 1200px
    const outH = Math.min(TARGET_PORTRAIT_H, Math.max(600, Math.round(sh)));
    const outW = Math.round(outH * targetRatio);

    fullCanvas.width = outW;
    fullCanvas.height = outH;
    const fctx = fullCanvas.getContext('2d');
    if (!fctx) throw new Error('無法建立圖片處理畫布');
    fctx.imageSmoothingEnabled = true;
    fctx.imageSmoothingQuality = 'high';
    fctx.drawImage(decoded.source, sx, sy, sw, sh, 0, 0, outW, outH);

    let imageBlob = await canvasToCompressedBlob(fullCanvas, 0.82);
    // Keep single-photo footprint comfortably within ~150-320KB for fast offline loads & quota discipline
    if (imageBlob.size > 340 * 1024) {
      imageBlob = await canvasToCompressedBlob(fullCanvas, 0.72);
    }

    thumbCanvas.width = THUMB_W;
    thumbCanvas.height = THUMB_H;
    const tctx = thumbCanvas.getContext('2d');
    if (!tctx) throw new Error('無法建立縮圖畫布');
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(fullCanvas, 0, 0, THUMB_W, THUMB_H);
    const thumbBlob = await canvasToCompressedBlob(thumbCanvas, 0.74);

    return {
      imageBlob,
      thumbBlob,
      width: outW,
      height: outH,
      mimeType: imageBlob.type || 'image/jpeg',
    };
  } finally {
    decoded.cleanup();
    // Explicitly free canvas backing stores for iOS Safari Jetsam discipline
    fullCanvas.width = 0;
    fullCanvas.height = 0;
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
  }
}

function buildFriendlyTitle(fileName?: string): string {
  const cleaned = (fileName ?? '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .trim();

  // Replace generic mobile camera filenames like IMG_4821 / PXL_2026... with a warm readable date title
  const isCameraCode = /^(img|pxl|dsc|mvimg|photo|screenshot|image)[ _-]?\d+/i.test(cleaned);
  if (!cleaned || isCameraCode) {
    const now = new Date();
    const m = now.getMonth() + 1;
    const d = now.getDate();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `相簿照片 ${m}/${d} ${hh}:${mm}`;
  }

  return cleaned.slice(0, 16);
}

export async function saveUploadedPhoto(file: File): Promise<SavePhotoResult> {
  const compressed = await compressPortraitPhoto(file);
  const now = Date.now();
  const id = `photo-${now}-${Math.random().toString(36).slice(2, 6)}`;

  const record: StoredPhotoRecord = {
    id,
    title: buildFriendlyTitle(file.name),
    createdAt: now,
    lastPlayedAt: now,
    mimeType: compressed.mimeType,
    width: compressed.width,
    height: compressed.height,
    byteSize: compressed.imageBlob.size + compressed.thumbBlob.size,
    imageBlob: compressed.imageBlob,
    thumbBlob: compressed.thumbBlob,
  };

  const db = await openPhotoDb();
  try {
    // 1. Store new photo
    const writeTx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
    writeTx.objectStore(PHOTO_STORE_NAME).put(record);
    await waitTransaction(writeTx);

    // 2. Enforce LRU quota (max 8 photos / 15 MB)
    const readTx = db.transaction(PHOTO_STORE_NAME, 'readonly');
    const allRecords = await txPromise<StoredPhotoRecord[]>(
      readTx.objectStore(PHOTO_STORE_NAME).getAll()
    );
    const evicted = selectPhotosToEvict(allRecords, { protectedId: record.id });

    if (evicted.length > 0) {
      const delTx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
      const store = delTx.objectStore(PHOTO_STORE_NAME);
      for (const item of evicted) {
        store.delete(item.id);
        clearAllProgressForPuzzle(item.id);
      }
      await waitTransaction(delTx);
    }

    return { record, evicted };
  } finally {
    db.close();
  }
}

export async function listStoredPhotos(): Promise<StoredPhotoRecord[]> {
  try {
    const db = await openPhotoDb();
    try {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readonly');
      const items = await txPromise<StoredPhotoRecord[]>(
        tx.objectStore(PHOTO_STORE_NAME).getAll()
      );
      return items.sort((a, b) => b.lastPlayedAt - a.lastPlayedAt);
    } finally {
      db.close();
    }
  } catch {
    return [];
  }
}

export async function getStoredPhoto(id: string): Promise<StoredPhotoRecord | null> {
  try {
    const db = await openPhotoDb();
    try {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readonly');
      const item = await txPromise<StoredPhotoRecord | undefined>(
        tx.objectStore(PHOTO_STORE_NAME).get(id)
      );
      return item ?? null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

export async function touchStoredPhoto(id: string): Promise<void> {
  try {
    const db = await openPhotoDb();
    try {
      const tx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
      const store = tx.objectStore(PHOTO_STORE_NAME);
      const existing = await txPromise<StoredPhotoRecord | undefined>(store.get(id));
      if (existing) {
        existing.lastPlayedAt = Date.now();
        store.put(existing);
      }
      await waitTransaction(tx);
    } finally {
      db.close();
    }
  } catch {
    // Non-fatal
  }
}

export async function deleteStoredPhoto(id: string): Promise<void> {
  clearAllProgressForPuzzle(id);
  const db = await openPhotoDb();
  try {
    const tx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
    tx.objectStore(PHOTO_STORE_NAME).delete(id);
    await waitTransaction(tx);
  } finally {
    db.close();
  }
}

export async function clearAllStoredPhotos(): Promise<number> {
  const items = await listStoredPhotos();
  for (const item of items) {
    clearAllProgressForPuzzle(item.id);
  }
  const db = await openPhotoDb();
  try {
    const tx = db.transaction(PHOTO_STORE_NAME, 'readwrite');
    tx.objectStore(PHOTO_STORE_NAME).clear();
    await waitTransaction(tx);
    return items.length;
  } finally {
    db.close();
  }
}

export async function getPhotoStorageStats(): Promise<PhotoStorageStats> {
  const items = await listStoredPhotos();
  const totalBytes = items.reduce((sum, item) => sum + item.byteSize, 0);
  return {
    count: items.length,
    totalBytes,
    maxCount: MAX_STORED_PHOTOS,
    maxBytes: MAX_TOTAL_PHOTO_BYTES,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

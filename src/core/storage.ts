import type { SavedProgress, SnapHintLevel } from './types';

const PROGRESS_KEY_PREFIX = 'linus_puzzle_progress_v1::';
const PREFS_KEY = 'linus_puzzle_prefs_v1';

export interface UserPrefs {
  lastPuzzleId: string;
  lastDifficultyId: string;
  showGuide: boolean;
  muted: boolean;
  snapHintLevel: SnapHintLevel;
}

export function loadPrefs(): Partial<UserPrefs> {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<UserPrefs>;
  } catch {
    return {};
  }
}

export function savePrefs(prefs: Partial<UserPrefs>): void {
  try {
    const merged = { ...loadPrefs(), ...prefs };
    localStorage.setItem(PREFS_KEY, JSON.stringify(merged));
  } catch {
    // Ignore private-mode storage errors
  }
}

function progressKey(puzzleId: string, difficultyId: string): string {
  return `${PROGRESS_KEY_PREFIX}${puzzleId}::${difficultyId}`;
}

export function loadProgress(
  puzzleId: string,
  difficultyId: string
): SavedProgress | null {
  try {
    const raw = localStorage.getItem(progressKey(puzzleId, difficultyId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedProgress;
    if (!Array.isArray(parsed.placedIds)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveProgress(progress: SavedProgress): void {
  try {
    localStorage.setItem(
      progressKey(progress.puzzleId, progress.difficultyId),
      JSON.stringify(progress)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearProgress(puzzleId: string, difficultyId: string): void {
  try {
    localStorage.removeItem(progressKey(puzzleId, difficultyId));
  } catch {
    // Ignore
  }
}

export function clearAllProgressForPuzzle(puzzleId: string): void {
  try {
    const prefix = `${PROGRESS_KEY_PREFIX}${puzzleId}::`;
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(prefix)) {
        toRemove.push(k);
      }
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
    }
  } catch {
    // Ignore
  }
}

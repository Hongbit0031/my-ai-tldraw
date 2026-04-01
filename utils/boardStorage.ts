import type { Board, Element, Point } from '../types';
import { appStore } from './localforageStore';

const BOARDS_STORAGE_KEY = 'boards.v1';
const ACTIVE_BOARD_STORAGE_KEY = 'boards.activeId.v1';

export async function migrateBoardsFromLocalStorage() {
  try {
    const rawBoards = localStorage.getItem(BOARDS_STORAGE_KEY);
    if (rawBoards) {
      await appStore.setItem(BOARDS_STORAGE_KEY, rawBoards);
      localStorage.removeItem(BOARDS_STORAGE_KEY);
    }
    const activeId = localStorage.getItem(ACTIVE_BOARD_STORAGE_KEY);
    if (activeId) {
      await appStore.setItem(ACTIVE_BOARD_STORAGE_KEY, activeId);
      localStorage.removeItem(ACTIVE_BOARD_STORAGE_KEY);
    }
  } catch (err) {
    console.warn('Board storage migration skipped:', err);
  }
}

type HistoryPatch = {
  type: 'patch';
  adds: Array<{ index: number; element: Element }>;
  removes: Array<{ index: number; element: Element; id: string }>;
  updates: Array<{ id: string; changes: Partial<Element>; before: Partial<Element> }>;
  order?: string[];
};

type HistorySnapshot = {
  type: 'snapshot';
  elements: Element[];
};

type HistoryOp = HistoryPatch | HistorySnapshot;

type HistoryBlob = {
  version: 1;
  snapshotEvery: number;
  base: Element[];
  ops: HistoryOp[];
  cursor: number;
};

type PersistedBoard = Omit<Board, 'history' | 'historyIndex'> & {
  historyBlob?: HistoryBlob;
  history?: Element[][];
  historyIndex?: number;
};

const SNAPSHOT_EVERY = 10;

const canStructuredClone = typeof structuredClone === 'function';
const deepClone = <T,>(value: T): T => {
  if (canStructuredClone) return structuredClone(value);
  return JSON.parse(JSON.stringify(value));
};

type HistoryCacheEntry = {
  historyLength: number;
  firstEntry: Element[] | null;
  secondLastEntry: Element[] | null;
  lastEntry: Element[] | null;
  blob: HistoryBlob;
};

const historyCache = new Map<string, HistoryCacheEntry>();

const isPoint = (value: any): value is Point =>
  value && typeof value === 'object' && typeof value.x === 'number' && typeof value.y === 'number';

const isPointArray = (value: any): value is Point[] =>
  Array.isArray(value) && value.every(isPoint);

const isNumberTuple = (value: any): value is [number, number] =>
  Array.isArray(value) &&
  value.length === 2 &&
  typeof value[0] === 'number' &&
  typeof value[1] === 'number';

const isValueEqual = (a: any, b: any): boolean => {
  if (a === b) return true;
  if (Number.isNaN(a) && Number.isNaN(b)) return true;

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    if (isPointArray(a) && isPointArray(b)) {
      for (let i = 0; i < a.length; i++) {
        if (a[i].x !== b[i].x || a[i].y !== b[i].y) return false;
      }
      return true;
    }
    if (isNumberTuple(a) && isNumberTuple(b)) {
      return a[0] === b[0] && a[1] === b[1];
    }
    for (let i = 0; i < a.length; i++) {
      if (!isValueEqual(a[i], b[i])) return false;
    }
    return true;
  }

  if (isPoint(a) && isPoint(b)) {
    return a.x === b.x && a.y === b.y;
  }

  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try {
      return JSON.stringify(a) === JSON.stringify(b);
    } catch {
      return false;
    }
  }

  return false;
};

const diffElements = (prev: Element[], next: Element[]): HistoryOp => {
  const prevMap = new Map<string, { el: Element; index: number }>();
  const nextMap = new Map<string, { el: Element; index: number }>();

  prev.forEach((el, index) => prevMap.set(el.id, { el, index }));
  next.forEach((el, index) => nextMap.set(el.id, { el, index }));

  if (prevMap.size !== prev.length || nextMap.size !== next.length) {
    return { type: 'snapshot', elements: deepClone(next) };
  }

  const adds: HistoryPatch['adds'] = [];
  const removes: HistoryPatch['removes'] = [];
  const updates: HistoryPatch['updates'] = [];

  for (const [id, { el, index }] of prevMap) {
    if (!nextMap.has(id)) {
      removes.push({ id, index, element: deepClone(el) });
    }
  }

  for (const [id, { el, index }] of nextMap) {
    if (!prevMap.has(id)) {
      adds.push({ index, element: deepClone(el) });
      continue;
    }

    const prevEl = prevMap.get(id)!.el;
    if (prevEl.type !== el.type) {
      removes.push({ id, index: prevMap.get(id)!.index, element: deepClone(prevEl) });
      adds.push({ index, element: deepClone(el) });
      continue;
    }

    const keys = new Set<string>([
      ...Object.keys(prevEl),
      ...Object.keys(el),
    ]);
    const changes: Partial<Element> = {};
    const before: Partial<Element> = {};

    keys.forEach(key => {
      const prevValue = (prevEl as any)[key];
      const nextValue = (el as any)[key];
      if (!isValueEqual(prevValue, nextValue)) {
        (changes as any)[key] = deepClone(nextValue);
        (before as any)[key] = deepClone(prevValue);
      }
    });

    if (Object.keys(changes).length > 0) {
      updates.push({ id, changes, before });
    }
  }

  const prevOrder = prev.map(el => el.id);
  const nextOrder = next.map(el => el.id);
  const orderChanged =
    prevOrder.length !== nextOrder.length ||
    prevOrder.some((id, idx) => id !== nextOrder[idx]);

  const patch: HistoryPatch = {
    type: 'patch',
    adds,
    removes,
    updates,
  };
  if (orderChanged) patch.order = nextOrder;

  return patch;
};

const applyPatch = (base: Element[], patch: HistoryPatch): Element[] => {
  let result = base.slice();

  if (patch.removes.length > 0) {
    const removes = [...patch.removes].sort((a, b) => b.index - a.index);
    for (const remove of removes) {
      if (remove.index >= 0 && remove.index < result.length && result[remove.index]?.id === remove.id) {
        result.splice(remove.index, 1);
      } else {
        result = result.filter(el => el.id !== remove.id);
      }
    }
  }

  if (patch.adds.length > 0) {
    const adds = [...patch.adds].sort((a, b) => a.index - b.index);
    for (const add of adds) {
      const index = Math.max(0, Math.min(add.index, result.length));
      result.splice(index, 0, deepClone(add.element));
    }
  }

  if (patch.updates.length > 0) {
    const updateMap = new Map<string, Partial<Element>>();
    patch.updates.forEach(update => updateMap.set(update.id, update.changes));
    result = result.map(el => {
      const changes = updateMap.get(el.id);
      if (!changes) return el;
      return { ...el, ...deepClone(changes) } as Element;
    });
  }

  if (patch.order) {
    const orderIndex = new Map(patch.order.map((id, idx) => [id, idx]));
    result = result.slice().sort((a, b) => {
      const ia = orderIndex.get(a.id);
      const ib = orderIndex.get(b.id);
      if (ia === undefined && ib === undefined) return 0;
      if (ia === undefined) return 1;
      if (ib === undefined) return -1;
      return ia - ib;
    });
  }

  return result;
};

const clampCursor = (cursor: number, length: number): number => {
  if (length <= 0) return 0;
  return Math.max(0, Math.min(cursor, length - 1));
};

const buildCacheEntry = (history: Element[][], blob: HistoryBlob): HistoryCacheEntry => {
  const length = history.length;
  return {
    historyLength: length,
    firstEntry: length ? history[0] : null,
    secondLastEntry: length > 1 ? history[length - 2] : null,
    lastEntry: length ? history[length - 1] : null,
    blob,
  };
};

const encodeHistory = (history: Element[][], cursor: number): HistoryBlob => {
  if (!history.length) {
    return {
      version: 1,
      snapshotEvery: SNAPSHOT_EVERY,
      base: [],
      ops: [],
      cursor: 0,
    };
  }

  const ops: HistoryOp[] = [];
  let prev = history[0];
  for (let i = 1; i < history.length; i++) {
    const next = history[i];
    if (i % SNAPSHOT_EVERY === 0) {
      ops.push({ type: 'snapshot', elements: deepClone(next) });
    } else {
      const op = diffElements(prev, next);
      ops.push(op.type === 'snapshot' ? op : op);
    }
    prev = next;
  }

  return {
    version: 1,
    snapshotEvery: SNAPSHOT_EVERY,
    base: deepClone(history[0]),
    ops,
    cursor: clampCursor(cursor, history.length),
  };
};

const decodeHistory = (blob: HistoryBlob | undefined, fallback: Element[]): { history: Element[][]; historyIndex: number } => {
  if (!blob) {
    return { history: [fallback], historyIndex: 0 };
  }
  const history: Element[][] = [];
  let current = deepClone(blob.base);
  history.push(current);
  for (const op of blob.ops) {
    if (op.type === 'snapshot') {
      current = deepClone(op.elements);
    } else {
      current = applyPatch(current, op);
    }
    history.push(current);
  }
  const historyIndex = clampCursor(blob.cursor, history.length);
  return { history, historyIndex };
};

const createHistoryBlob = (boardId: string, history: Element[][], cursor: number): HistoryBlob => {
  const length = history.length;
  const clampedCursor = clampCursor(cursor, length);
  const cached = historyCache.get(boardId);

  if (!cached) {
    return encodeHistory(history, clampedCursor);
  }

  const expectedOpsLength = Math.max(0, length - 1);
  const cachedOpsLength = cached.blob.ops.length;
  const atTip = clampedCursor === length - 1;
  const sameLength = length === cached.historyLength;
  const sameFirst = cached.firstEntry === (length ? history[0] : null);
  const sameLast = cached.lastEntry === (length ? history[length - 1] : null);

  if (sameLength && sameFirst && sameLast && cachedOpsLength === expectedOpsLength) {
    cached.blob.cursor = clampedCursor;
    return cached.blob;
  }

  const canAppend =
    length > cached.historyLength &&
    sameFirst &&
    cached.lastEntry === history[cached.historyLength - 1] &&
    cachedOpsLength === cached.historyLength - 1 &&
    atTip;

  if (canAppend) {
    let prev = history[cached.historyLength - 1];
    for (let i = cached.historyLength; i < length; i++) {
      const next = history[i];
      if (i % SNAPSHOT_EVERY === 0) {
        cached.blob.ops.push({ type: 'snapshot', elements: deepClone(next) });
      } else {
        const op = diffElements(prev, next);
        cached.blob.ops.push(op.type === 'snapshot' ? op : op);
      }
      prev = next;
    }
    cached.blob.cursor = clampedCursor;
    return cached.blob;
  }

  const canUpdateLast =
    length > 0 &&
    sameFirst &&
    cached.secondLastEntry === (length > 1 ? history[length - 2] : null) &&
    atTip &&
    cachedOpsLength === expectedOpsLength;

  if (canUpdateLast) {
    if (length === 1) {
      cached.blob.base = deepClone(history[0]);
      cached.blob.ops = [];
    } else {
      const i = length - 1;
      const prev = history[i - 1];
      const next = history[i];
      if (i % SNAPSHOT_EVERY === 0) {
        cached.blob.ops[i - 1] = { type: 'snapshot', elements: deepClone(next) };
      } else {
        const op = diffElements(prev, next);
        cached.blob.ops[i - 1] = op.type === 'snapshot' ? op : op;
      }
    }
    cached.blob.cursor = clampedCursor;
    return cached.blob;
  }

  return encodeHistory(history, clampedCursor);
};

const normalizeBoard = (board: any): Board | null => {
  if (!board || typeof board !== 'object') return null;
  const id = typeof board.id === 'string' ? board.id : '';
  if (!id) return null;
  const name = typeof board.name === 'string' ? board.name : 'Untitled';
  const elements = Array.isArray(board.elements) ? board.elements : [];
  const panOffset =
    board.panOffset &&
    typeof board.panOffset.x === 'number' &&
    typeof board.panOffset.y === 'number'
      ? board.panOffset
      : { x: 0, y: 0 };
  const zoom = typeof board.zoom === 'number' ? board.zoom : 1;
  const canvasBackgroundColor =
    typeof board.canvasBackgroundColor === 'string'
      ? board.canvasBackgroundColor
      : '#FFFFFF';

  const persisted = board as PersistedBoard;
  const historyFromBlob = decodeHistory(persisted.historyBlob, elements);
  const history = Array.isArray(persisted.history) ? persisted.history : historyFromBlob.history;
  const historyIndex = typeof persisted.historyIndex === 'number' ? persisted.historyIndex : historyFromBlob.historyIndex;

  return {
    id,
    name,
    elements,
    history: history.length ? history : [elements],
    historyIndex: history.length ? Math.max(0, Math.min(historyIndex, history.length - 1)) : 0,
    panOffset,
    zoom,
    canvasBackgroundColor,
  };
};

export async function loadBoards(): Promise<Board[]> {
  try {
    const raw = await appStore.getItem<unknown>(BOARDS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed.map(normalizeBoard).filter(Boolean) as Board[];
  } catch (err) {
    console.error('Load boards failed:', err);
    return [];
  }
}

export async function saveBoards(boards: Board[]): Promise<void> {
  const payload: PersistedBoard[] = boards.map(({ history, historyIndex, ...rest }) => {
    const blob = createHistoryBlob(rest.id, history, historyIndex);
    historyCache.set(rest.id, buildCacheEntry(history, blob));
    return {
      ...rest,
      historyBlob: blob,
    };
  });
  await appStore.setItem(BOARDS_STORAGE_KEY, payload);
}

export async function loadActiveBoardId(): Promise<string | null> {
  try {
    return (await appStore.getItem<string>(ACTIVE_BOARD_STORAGE_KEY)) || null;
  } catch (err) {
    console.error('Load active board id failed:', err);
    return null;
  }
}

export async function saveActiveBoardId(id: string): Promise<void> {
  await appStore.setItem(ACTIVE_BOARD_STORAGE_KEY, id);
}

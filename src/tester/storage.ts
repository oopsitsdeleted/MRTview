import type { RideSessionLog, SavedSessionSummary } from './types';

const DB_NAME = 'mrtview-field-tester';
const STORE_NAME = 'sessions';
const DB_VERSION = 1;

interface StoredSessionRecord {
  id: string;
  summary: SavedSessionSummary;
  log: RideSessionLog;
}

/** In-memory fallback used in Node/Vitest or when IndexedDB is blocked (e.g. private browsing). */
const memoryStore = new Map<string, StoredSessionRecord>();

let cachedDbPromise: Promise<IDBDatabase | null> | null = null;
let utf8Encoder: TextEncoder | null = null;

function stringByteLength(str: string): number {
  if (typeof TextEncoder !== 'undefined') {
    if (!utf8Encoder) utf8Encoder = new TextEncoder();
    return utf8Encoder.encode(str).byteLength;
  }
  return str.length;
}

function cloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function computeDurationSec(log: RideSessionLog): number {
  let maxTms = 0;
  if (log.samples.length > 0) {
    const last = log.samples[log.samples.length - 1];
    if (typeof last[0] === 'number' && Number.isFinite(last[0])) {
      maxTms = Math.max(maxTms, last[0]);
    }
  }
  if (log.markers.length > 0) {
    const lastM = log.markers[log.markers.length - 1];
    if (Number.isFinite(lastM.tMs)) {
      maxTms = Math.max(maxTms, lastM.tMs);
    }
  }
  if (log.gps.length > 0) {
    const lastG = log.gps[log.gps.length - 1];
    if (Number.isFinite(lastG.tMs)) {
      maxTms = Math.max(maxTms, lastG.tMs);
    }
  }
  if (maxTms > 0) {
    return Math.round(maxTms / 100) / 10;
  }
  if (log.meta.endedAtIso) {
    const startMs = Date.parse(log.meta.createdAtIso);
    const endMs = Date.parse(log.meta.endedAtIso);
    if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs) {
      return Math.round((endMs - startMs) / 100) / 10;
    }
  }
  return 0;
}

/**
 * Fast, accurate UTF-8 JSON byte-size estimate for a `RideSessionLog`.
 * Exact for small sessions (<= 64 samples) and O(1) sampled for large 60 Hz logs.
 */
export function estimateLogBytes(log: RideSessionLog): number {
  const sampleCount = log.samples.length;
  if (sampleCount <= 64 && log.markers.length <= 64 && log.gps.length <= 64) {
    return stringByteLength(JSON.stringify(log));
  }

  const overhead =
    stringByteLength(JSON.stringify(log.meta)) +
    stringByteLength(JSON.stringify(log.columns)) +
    64; // wrapper braces, field keys, array brackets

  let samplesBytes = 0;
  if (sampleCount > 0) {
    const probes = Math.min(32, sampleCount);
    let probedBytes = 0;
    for (let i = 0; i < probes; i++) {
      const idx =
        probes === 1
          ? 0
          : Math.min(sampleCount - 1, Math.floor((i * (sampleCount - 1)) / (probes - 1)));
      probedBytes += JSON.stringify(log.samples[idx]).length + 1;
    }
    samplesBytes = Math.round((probedBytes / probes) * sampleCount);
  }

  let markersBytes = 0;
  if (log.markers.length <= 256) {
    markersBytes = stringByteLength(JSON.stringify(log.markers));
  } else {
    const probes = 16;
    let probedBytes = 0;
    for (let i = 0; i < probes; i++) {
      const idx = Math.floor((i * (log.markers.length - 1)) / (probes - 1));
      probedBytes += stringByteLength(JSON.stringify(log.markers[idx])) + 1;
    }
    markersBytes = Math.round((probedBytes / probes) * log.markers.length);
  }

  let gpsBytes = 0;
  if (log.gps.length <= 256) {
    gpsBytes = JSON.stringify(log.gps).length;
  } else {
    const probes = 16;
    let probedBytes = 0;
    for (let i = 0; i < probes; i++) {
      const idx = Math.floor((i * (log.gps.length - 1)) / (probes - 1));
      probedBytes += JSON.stringify(log.gps[idx]).length + 1;
    }
    gpsBytes = Math.round((probedBytes / probes) * log.gps.length);
  }

  return overhead + samplesBytes + markersBytes + gpsBytes;
}

function buildSummary(log: RideSessionLog): SavedSessionSummary {
  return {
    id: log.meta.id,
    createdAtIso: log.meta.createdAtIso,
    lineId: log.meta.lineId,
    startStationCode: log.meta.startStationCode,
    direction: log.meta.direction,
    source: log.meta.source,
    durationSec: computeDurationSec(log),
    sampleCount: log.samples.length,
    markerCount: log.markers.length,
    gpsCount: log.gps.length,
    approxBytes: estimateLogBytes(log),
    notes: log.meta.notes,
  };
}

function isIndexedDbAvailable(): boolean {
  try {
    return (
      typeof globalThis !== 'undefined' &&
      'indexedDB' in globalThis &&
      globalThis.indexedDB !== null &&
      globalThis.indexedDB !== undefined &&
      typeof globalThis.indexedDB.open === 'function'
    );
  } catch {
    return false;
  }
}

function openDatabase(): Promise<IDBDatabase | null> {
  if (!isIndexedDbAvailable()) {
    return Promise.resolve(null);
  }
  if (cachedDbPromise) {
    return cachedDbPromise;
  }

  cachedDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const request = globalThis.indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          cachedDbPromise = null;
        };
        db.onclose = () => {
          cachedDbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        cachedDbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        cachedDbPromise = null;
        resolve(null);
      };
    } catch {
      cachedDbPromise = null;
      resolve(null);
    }
  });

  return cachedDbPromise;
}

function unpackRecord(raw: unknown): StoredSessionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const candidate = raw as Partial<StoredSessionRecord> & Partial<RideSessionLog>;
  if (candidate.log && candidate.log.meta && typeof candidate.log.meta.id === 'string') {
    return {
      id: candidate.log.meta.id,
      summary: candidate.summary ?? buildSummary(candidate.log),
      log: candidate.log,
    };
  }
  if (candidate.meta && typeof candidate.meta.id === 'string') {
    const legacyLog = candidate as RideSessionLog;
    return {
      id: legacyLog.meta.id,
      summary: buildSummary(legacyLog),
      log: legacyLog,
    };
  }
  return null;
}

function sortSummariesNewestFirst(
  list: SavedSessionSummary[]
): SavedSessionSummary[] {
  return list.sort((a, b) => {
    const ta = Date.parse(a.createdAtIso);
    const tb = Date.parse(b.createdAtIso);
    if (Number.isFinite(ta) && Number.isFinite(tb) && tb !== ta) {
      return tb - ta;
    }
    return b.createdAtIso.localeCompare(a.createdAtIso);
  });
}

/**
 * Save or overwrite a ride session log in IndexedDB (falling back to in-memory storage).
 */
export async function saveSessionLog(log: RideSessionLog): Promise<void> {
  const record: StoredSessionRecord = {
    id: log.meta.id,
    summary: buildSummary(log),
    log,
  };

  const db = await openDatabase();
  if (!db) {
    memoryStore.set(record.id, cloneValue(record));
    return;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB write failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB write aborted'));
    });
    // Remove any older fallback entry once IndexedDB commit succeeds
    memoryStore.delete(record.id);
  } catch {
    // Fallback if quota exceeded or private-mode DB throws on write
    memoryStore.set(record.id, cloneValue(record));
  }
}

/**
 * Load a saved ride session log by ID, or `null` if not found.
 */
export async function loadSessionLog(id: string): Promise<RideSessionLog | null> {
  // Prefer newer in-memory fallback record when an IndexedDB write degraded
  const mem = memoryStore.get(id);
  if (mem) {
    return cloneValue(mem.log);
  }

  const db = await openDatabase();
  if (db) {
    try {
      const raw = await new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error ?? new Error('IndexedDB read failed'));
      });
      const unpacked = unpackRecord(raw);
      if (unpacked) return unpacked.log;
    } catch {
      // Ignore read errors on degraded IndexedDB
    }
  }

  return null;
}

/**
 * List summaries of all saved ride sessions, sorted newest first.
 */
export async function listSessionSummaries(): Promise<SavedSessionSummary[]> {
  const byId = new Map<string, SavedSessionSummary>();

  const db = await openDatabase();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (!cursor) {
            resolve();
            return;
          }
          const unpacked = unpackRecord(cursor.value);
          if (unpacked) {
            byId.set(unpacked.id, unpacked.summary);
          }
          cursor.continue();
        };
        req.onerror = () => reject(req.error ?? new Error('IndexedDB cursor failed'));
      });
    } catch {
      // Fall back to whatever is in memoryStore
    }
  }

  // Memory entries exist only when IndexedDB is absent or a newer write fell back
  for (const [id, rec] of memoryStore.entries()) {
    byId.set(id, { ...rec.summary });
  }

  return sortSummariesNewestFirst(Array.from(byId.values()));
}

/**
 * Delete a saved ride session log by ID.
 */
export async function deleteSessionLog(id: string): Promise<void> {
  memoryStore.delete(id);

  const db = await openDatabase();
  if (!db) return;

  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('IndexedDB delete failed'));
      tx.onabort = () => reject(tx.error ?? new Error('IndexedDB delete aborted'));
    });
  } catch {
    // Ignore errors when deleting from degraded IndexedDB
  }
}

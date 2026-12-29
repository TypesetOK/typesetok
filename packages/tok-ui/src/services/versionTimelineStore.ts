/**
 * Named and automatic restore points per document, kept in IndexedDB on this computer
 * (documents can embed images, which is too much for settings.json).
 */
export interface VersionPoint {
  id: string;
  documentId: string;
  name: string;
  /** Automatic points are pruned; points the user named are kept until deleted. */
  automatic: boolean;
  createdAt: number;
  pageCount: number;
  wordCount: number;
  documentJson: string;
}

export type NewVersionPoint = Omit<VersionPoint, 'id' | 'createdAt'>;

export interface VersionBackend {
  list(documentId: string): Promise<VersionPoint[]>;
  put(point: VersionPoint): Promise<void>;
  remove(id: string): Promise<void>;
}

export const MAX_AUTOMATIC_POINTS = 15;

const DB_NAME = 'tok-version-timeline';
const STORE = 'points';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

class IndexedDbBackend implements VersionBackend {
  private db: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (!this.db) {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        req.result.createObjectStore(STORE, { keyPath: 'id' }).createIndex('documentId', 'documentId');
      };
      this.db = request(req).catch((err) => {
        this.db = null;
        throw err;
      });
    }
    return this.db;
  }

  public async list(documentId: string): Promise<VersionPoint[]> {
    const db = await this.open();
    return request(db.transaction(STORE).objectStore(STORE).index('documentId').getAll(documentId));
  }

  private async write(run: (store: IDBObjectStore) => void): Promise<void> {
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      run(tx.objectStore(STORE));
    });
  }

  public put(point: VersionPoint): Promise<void> {
    return this.write((store) => store.put(point));
  }

  public remove(id: string): Promise<void> {
    return this.write((store) => store.delete(id));
  }
}

export class VersionTimelineStore {
  private sequence = 0;

  constructor(private readonly backend: VersionBackend = new IndexedDbBackend()) {}

  /** Newest first. */
  public async list(documentId: string): Promise<VersionPoint[]> {
    const points = await this.backend.list(documentId);
    return points.sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id));
  }

  /** Adds a point. An automatic point identical to the newest one is skipped (returns null). */
  public async add(point: NewVersionPoint): Promise<VersionPoint | null> {
    const existing = await this.list(point.documentId);
    if (point.automatic && existing[0]?.documentJson === point.documentJson) return null;
    const createdAt = Date.now();
    const id = `${createdAt.toString(36)}-${String(this.sequence++).padStart(6, '0')}`;
    const saved: VersionPoint = { ...point, id, createdAt };
    await this.backend.put(saved);
    if (point.automatic) {
      const surplus = existing.filter((p) => p.automatic).slice(MAX_AUTOMATIC_POINTS - 1);
      for (const old of surplus) await this.backend.remove(old.id);
    }
    return saved;
  }

  public remove(id: string): Promise<void> {
    return this.backend.remove(id);
  }
}

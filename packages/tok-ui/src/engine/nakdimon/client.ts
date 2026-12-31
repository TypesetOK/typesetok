import type { Pointing } from './model.js';

/** Characters sent to the worker at once: about two seconds of work, so progress and cancelling stay responsive. */
const CHUNK_CHARS = 2000;

interface Reply {
  id: number;
  result?: Pointing[];
  error?: string;
}

/** Vocalizes paragraphs with the bundled Nakdimon model. Results are kept until `dispose`. */
export class NakdimonClient {
  private worker: Worker | null = null;
  private pending = new Map<number, { resolve: (value: Pointing[]) => void; reject: (reason: Error) => void }>();
  private known = new Map<string, Pointing>();
  private nextId = 1;

  /** Null when `isCancelled` turned true before the end. */
  public async point(texts: string[], onProgress: (done: number, total: number) => void, isCancelled: () => boolean): Promise<Pointing[] | null> {
    const missing = [...new Set(texts)].filter((text) => !this.known.has(text));
    const total = missing.reduce((sum, text) => sum + text.length, 0);
    let done = 0;
    for (let i = 0; i < missing.length;) {
      if (isCancelled()) return null;
      onProgress(done, total);
      const chunk: string[] = [];
      let size = 0;
      while (i < missing.length && (!chunk.length || size + missing[i].length <= CHUNK_CHARS)) {
        size += missing[i].length;
        chunk.push(missing[i++]);
      }
      const result = await this.request(chunk);
      chunk.forEach((text, k) => this.known.set(text, result[k]));
      done += size;
    }
    return isCancelled() ? null : texts.map((text) => this.known.get(text)!);
  }

  public dispose(): void {
    this.fail(new Error('disposed'));
    this.known.clear();
  }

  private request(texts: string[]): Promise<Pointing[]> {
    return new Promise((resolve, reject) => {
      this.worker ??= this.start();
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ id, texts });
    });
  }

  private start(): Worker {
    const worker = new Worker(new URL('./nakdimonWorker.js', document.baseURI), { type: 'module' });
    worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      const request = this.pending.get(data.id);
      this.pending.delete(data.id);
      if (data.result) request?.resolve(data.result);
      else this.fail(new Error(data.error), request);
    };
    worker.onerror = (event) => this.fail(new Error(event.message || 'worker'));
    return worker;
  }

  /** Drops the worker, so that the next request starts a fresh one. */
  private fail(reason: Error, first?: { reject: (reason: Error) => void }): void {
    this.worker?.terminate();
    this.worker = null;
    first?.reject(reason);
    for (const { reject } of this.pending.values()) reject(reason);
    this.pending.clear();
  }
}

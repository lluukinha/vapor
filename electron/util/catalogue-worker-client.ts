import { Worker } from 'worker_threads';
import path from 'path';

/** A worker owns bulk catalogue/EPG work; the streaming server stays responsive in main. */
export class CatalogueWorker {
  private readonly worker: Worker;
  private nextId = 0;
  private readonly pending = new Map<number, { resolve: (value: any) => void; reject: (reason: Error) => void }>();
  private failure?: Error;
  readonly ready: Promise<void>;

  constructor(dbDir: string, development = false) {
    this.worker = new Worker(path.join(__dirname, 'catalogue-worker.js'), { workerData: { dbDir, development } });
    let readyResolve!: () => void;
    let readyReject!: (error: Error) => void;
    this.ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
    const fail = (error: Error) => {
      this.failure = error;
      readyReject(error);
      for (const request of this.pending.values()) request.reject(error);
      this.pending.clear();
    };
    this.worker.on('message', message => {
      if (message.ready) { readyResolve(); return; }
      const request = this.pending.get(message.id);
      if (!request) return;
      this.pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error)); else request.resolve(message.result);
    });
    this.worker.on('error', fail);
    this.worker.on('exit', code => fail(new Error(`Catalogue worker exited (${code})`)));
  }

  async call(method: string, ...args: any[]): Promise<any> {
    await this.ready;
    if (this.failure) throw this.failure;
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try { this.worker.postMessage({ id, method, args }); }
      catch (error) { this.pending.delete(id); reject(error); }
    });
  }

  async stop(): Promise<void> { await this.worker.terminate(); }
}

export const CATALOGUE_CHANNELS = ["get-channel-page", "get-series-info", "update-settings", "set-default-playlist", "get-playlists", "get-settings", "get-home", "get-categories", "favourite-channel", "get-channels", "get-show-episodes", "get-series-info-map", "fetch-series-episodes", "update-channel-duration", "get-resume-channels", "update-channel-current-time", "clear-series-progress", "clear-all-progress", "hide-category", "hide-channel", "block-category", "block-channel", "delete-playlist", "update-playlist", "refresh-playlist", "save-playlist", "download-epg", "force-download-epg", "get-vod-info", "get-epg-programs", "get-epg-day"];

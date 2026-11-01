import { Observable } from 'rxjs';
import { IChannel } from '../models/channel.model';

/** One page request at a time. Unsubscribing invalidates late IPC results. */
export class PagedCatalogue {
  private requestUntil?: (index: number) => void;

  open(playlistId: number, type: string, category: string, filter: string, showHidden: boolean): Observable<IChannel[]> {
    return new Observable(subscriber => {
      let disposed = false;
      let loading = false;
      let complete = false;
      let wanted = 150;
      let items: IChannel[] = [];
      subscriber.next(items);
      const load = async () => {
        if (loading || disposed || complete) return;
        loading = true;
        try {
          while (!disposed && !complete && items.length < wanted) {
            const page = await window.electronAPI.getChannelPage(playlistId, type, category, filter, showHidden, items.length, 150);
            if (disposed) return;
            items = [...items, ...page.items];
            complete = !page.hasMore;
            subscriber.next(items);
          }
        } catch (error) { if (!disposed) subscriber.error(error); }
        finally { loading = false; }
      };
      const request = (index: number) => { wanted = Math.max(wanted, index + 150); void load(); };
      this.requestUntil = request;
      void load();
      return () => {
        disposed = true;
        if (this.requestUntil === request) this.requestUntil = undefined;
      };
    });
  }

  ensureIndex(index: number): void { this.requestUntil?.(index); }
}

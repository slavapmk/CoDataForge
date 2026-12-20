export type PageState<T> = { key: string; items: T[]; cursor: string | null; loading: boolean; error: unknown | null; failedAppend: boolean };

/** Owns the lifecycle of a filtered, cursor-paginated list. */
export class DatasetLoader<Q, T> {
  private sequence = 0;
  private query: Q | null = null;
  private listeners = new Set<() => void>();
  private state: PageState<T> = { key: '', items: [], cursor: null, loading: true, error: null, failedAppend: false };
  constructor(private fetchPage: (query: Q, cursor: string | null) => Promise<{ items: T[]; next_cursor: string | null }>) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.state;
  private publish(state: PageState<T>) { this.state = state; this.listeners.forEach((listener) => listener()); }
  invalidate = () => { this.sequence++; };
  start(key: string, query: Q) {
    this.query = query;
    this.publish({ key, items: [], cursor: null, loading: true, error: null, failedAppend: false });
    return this.load(false);
  }
  load = async (append = false) => {
    if (this.query === null || (append && (this.state.loading || !this.state.cursor))) return;
    const sequence = ++this.sequence;
    const query = this.query;
    const cursor = append ? this.state.cursor : null;
    this.publish({ ...this.state, loading: true, error: null, failedAppend: false });
    try {
      const page = await this.fetchPage(query, cursor);
      if (sequence !== this.sequence) return;
      this.publish({ ...this.state, items: append ? [...this.state.items, ...page.items] : page.items, cursor: page.next_cursor, loading: false });
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.publish({ ...this.state, loading: false, error, failedAppend: append });
    }
  };
}

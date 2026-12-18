// SSE 事件流 + 聚焦兜底（不用轮询）
type Handler = (data: any) => void;

const handlers = new Map<string, Set<Handler>>();
let es: EventSource | null = null;
let connected = false;
const connectionHandlers = new Set<(connected: boolean) => void>();

export function onSse(event: string, fn: Handler): () => void {
  if (!handlers.has(event)) handlers.set(event, new Set());
  handlers.get(event)!.add(fn);
  return () => handlers.get(event)?.delete(fn);
}

function dispatch(event: string, data: any): void {
  for (const fn of handlers.get(event) ?? []) {
    try { fn(data); } catch { /* ignore listener errors */ }
  }
}

export function onSseConnected(fn: (connected: boolean) => void): () => void {
  connectionHandlers.add(fn);
  fn(connected);
  return () => connectionHandlers.delete(fn);
}

export function connectSse(): void {
  if (es) return;
  if (typeof EventSource === 'undefined') return;
  es = new EventSource('/api/events');
  es.onopen = () => {
    connected = true;
    connectionHandlers.forEach(fn => fn(true));
  };
  es.onerror = () => {
    connected = false;
    connectionHandlers.forEach(fn => fn(false));
  };
  for (const ev of ['index.updated', 'task.progress', 'task.log', 'task.done']) {
    es.addEventListener(ev, (e: MessageEvent) => {
      try { dispatch(ev, JSON.parse(e.data)); } catch { /* ignore */ }
    });
  }
}

export function closeSse(): void {
  es?.close();
  es = null;
  connected = false;
  connectionHandlers.forEach(fn => fn(false));
}

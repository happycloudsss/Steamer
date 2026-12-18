import { EventEmitter } from 'node:events';

export interface SteamerEvent {
  event: 'index.updated' | 'task.progress' | 'task.log' | 'task.done';
  data: any;
}

export const bus = new EventEmitter();
bus.setMaxListeners(100);

export function emitEvent(event: SteamerEvent['event'], data: any): void {
  bus.emit('event', { event, data });
}

export function subscribe(fn: (ev: SteamerEvent) => void): () => void {
  bus.on('event', fn);
  return () => bus.off('event', fn);
}

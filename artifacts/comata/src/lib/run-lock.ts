import { useEffect, useState, useSyncExternalStore } from 'react';

/** One in-flight run per session across all code elements + shared rate-limit cooldown. */
type State = { runningId: string | null; retryUntil: number };
let state: State = { runningId: null, retryUntil: 0 };
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export const runLock = {
  get: () => state,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  tryAcquire(id: string) {
    if (state.runningId || Date.now() < state.retryUntil) return false;
    state = { ...state, runningId: id };
    emit();
    return true;
  },
  release() {
    state = { ...state, runningId: null };
    emit();
  },
  cooldown(seconds: number) {
    state = { ...state, retryUntil: Date.now() + seconds * 1000 };
    emit();
  },
};

export function useRunLock() {
  const s = useSyncExternalStore(runLock.subscribe, runLock.get);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (s.retryUntil <= Date.now()) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [s.retryUntil]);
  const remaining = Math.max(0, Math.ceil((s.retryUntil - now) / 1000));
  return { runningId: s.runningId, cooldown: remaining };
}

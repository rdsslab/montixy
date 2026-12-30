/**
 * Cerrojo exclusivo para trabajos pesados de ffmpeg (exportación y proxies).
 * Evita dos procesos ffmpeg simultáneos en equipos i3 / 8 GB y da prioridad a exportaciones.
 */
let busy = false;
const waiters: { resolve: (release: () => void) => void; priority: number; seq: number }[] = [];
let seq = 0;

function release() {
  if (!waiters.length) {
    busy = false;
    return;
  }
  waiters.sort((a, b) => b.priority - a.priority || a.seq - b.seq);
  const next = waiters.shift()!;
  next.resolve(release);
}

export function acquireHeavySlot(priority = 0): Promise<() => void> {
  return new Promise((resolve) => {
    waiters.push({ resolve, priority, seq: seq++ });
    if (!busy) {
      busy = true;
      release();
    }
  });
}

export function heavyJobBusy(): boolean {
  return busy;
}

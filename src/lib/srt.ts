export interface SubtitleCue {
  id?: string | number;
  startMs: number;
  endMs: number;
  text: string;
}

export function parseTimestamp(ts: string): number {
  const m = ts.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
  if (!m) return 0;
  const [, h, min, s, ms] = m;
  return ((+h * 3600 + +min * 60 + +s) * 1000) + +ms.padEnd(3, '0');
}

export function formatTimestamp(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const h = Math.floor(clamped / 3600000);
  const min = Math.floor((clamped % 3600000) / 60000);
  const s = Math.floor((clamped % 60000) / 1000);
  const milli = clamped % 1000;
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(milli).padStart(3, '0')}`;
}

export function parseSrt(content: string): SubtitleCue[] {
  const blocks = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n\s*\n/);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').filter((l) => l.trim().length > 0);
    if (!lines.length) continue;
    let i = 0;
    if (/^\d+$/.test(lines[0].trim())) i = 1;
    const timeLine = lines[i];
    if (!timeLine) continue;
    const [start, end] = timeLine.split('-->');
    if (!start || !end) continue;
    cues.push({
      startMs: parseTimestamp(start),
      endMs: parseTimestamp(end),
      text: lines.slice(i + 1).join('\n').trim()
    });
  }
  return cues.filter((c) => c.endMs > c.startMs).sort((a, b) => a.startMs - b.startMs);
}

export function toSrt(cues: SubtitleCue[]): string {
  return cues
    .slice()
    .sort((a, b) => a.startMs - b.startMs)
    .map((c, i) => `${i + 1}\n${formatTimestamp(c.startMs)} --> ${formatTimestamp(c.endMs)}\n${c.text}\n`)
    .join('\n');
}

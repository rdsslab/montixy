<script lang="ts">
  import { tick } from 'svelte';
  import { formatTimestamp } from '$lib/srt';
  import { ZOOM_MIN, ZOOM_MAX, ZOOM_STEP, pctToPxPerSec } from '$lib/zoom';

  interface Cue { id?: string | number; startMs: number; endMs: number; text: string }
  let {
    subtitles = $bindable<Cue[]>([]),
    duration = $bindable(0),
    currentMs = 0,
    t = (k: string) => k,
    onSeek = (_sec: number) => {}
  }: { subtitles: Cue[]; duration: number; currentMs: number; t?: (k: string) => string; onSeek?: (sec: number) => void } = $props();

  /** Zoom propio de esta timeline (porcentaje 10–200, independiente del de pistas). */
  let zoomPct = $state(100);
  const pxPerSec = $derived(pctToPxPerSec(zoomPct));
  let selectedId = $state<string | number | null>(null);
  let scrollEl = $state<HTMLDivElement | null>(null);
  let drag = $state<{ index: number; mode: 'move' | 'start' | 'end'; originX: number; origStart: number; origEnd: number } | null>(null);
  let snapTargets = $derived.by(() => {
    const s = new Set<number>([Math.round(currentMs)]);
    for (const c of subtitles) { s.add(c.startMs); s.add(c.endMs); }
    return [...s];
  });

  function px(ms: number) { return (ms / 1000) * pxPerSec; }
  function msFromPx(p: number) { return Math.round((p / pxPerSec) * 1000); }
  function snap(ms: number): number {
    const threshold = 8 / pxPerSec * 1000;
    let best = ms, dist = threshold;
    for (const target of snapTargets) {
      const d = Math.abs(target - ms);
      if (d < dist) { dist = d; best = target; }
    }
    return Math.max(0, best);
  }

  /** Cambia el zoom anclando el playhead a su posición actual en pantalla (no hace scroll aleatorio). */
  async function onZoom(e: Event) {
    const newPct = Number((e.currentTarget as HTMLInputElement).value);
    const el = scrollEl;
    if (!el) { zoomPct = newPct; return; }
    const anchorX = (currentMs / 1000) * pxPerSec - el.scrollLeft;
    zoomPct = newPct;
    await tick();
    el.scrollLeft = Math.max(0, (currentMs / 1000) * pxPerSec - anchorX);
  }

  function onSeekClick(e: MouseEvent) {
    if (!scrollEl) return;
    const rect = scrollEl.getBoundingClientRect();
    const x = e.clientX - rect.left + scrollEl.scrollLeft;
    onSeek(snap(msFromPx(x)) / 1000);
  }

  let activeIndex = $derived(subtitles.findIndex((c) => currentMs >= c.startMs && currentMs <= c.endMs));
  let lastAutoScroll = -1;
  $effect(() => {
    const idx = activeIndex;
    if (idx < 0 || idx === lastAutoScroll || !scrollEl) return;
    lastAutoScroll = idx;
    const c = subtitles[idx];
    const left = px(c.startMs);
    const right = px(c.endMs);
    const viewLeft = scrollEl.scrollLeft;
    const viewRight = viewLeft + scrollEl.clientWidth;
    if (left < viewLeft || right > viewRight) {
      scrollEl.scrollTo({ left: Math.max(0, left - 80), behavior: 'smooth' });
    }
  });

  function startDrag(e: PointerEvent, index: number, mode: 'move' | 'start' | 'end') {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    selectedId = subtitles[index].id ?? index;
    drag = { index, mode, originX: e.clientX, origStart: subtitles[index].startMs, origEnd: subtitles[index].endMs };
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag) return;
    const dxMs = ((e.clientX - drag.originX) / pxPerSec) * 1000;
    const cue = subtitles[drag.index];
    if (drag.mode === 'move') {
      const len = drag.origEnd - drag.origStart;
      let start = snap(drag.origStart + dxMs);
      start = Math.max(0, Math.min(start, Math.max(0, (duration * 1000) - len)));
      cue.startMs = Math.round(start);
      cue.endMs = Math.round(start + len);
    } else if (drag.mode === 'start') {
      cue.startMs = Math.min(snap(drag.origStart + dxMs), cue.endMs - 100);
    } else {
      cue.endMs = Math.max(snap(drag.origEnd + dxMs), cue.startMs + 100);
    }
    subtitles = [...subtitles].sort((a, b) => a.startMs - b.startMs);
  }

  function endDrag() { drag = null; }

  function cueStyle(c: Cue) {
    return `left:${px(c.startMs)}px;width:${Math.max(12, px(c.endMs - c.startMs))}px`;
  }

  export function addCue(atMs?: number) {
    const start = Math.round(atMs ?? currentMs);
    const end = Math.min(Math.max(start + 2500, start + 100), Math.round(duration * 1000) || start + 2500);
    subtitles = [...subtitles, { startMs: start, endMs: end, text: 'Nuevo subtítulo' }].sort((a, b) => a.startMs - b.startMs);
  }

  export function deleteCue(index: number) {
    subtitles = subtitles.filter((_, i) => i !== index);
  }
</script>

<div class="sub-timeline">
  <div class="toolbar">
    <span class="hint">{t('subtitleHint')}</span>
    <button onclick={() => addCue()}>＋ {t('addSubtitle')}</button>
    <label class="zoom">{t('zoom')}
      <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={ZOOM_STEP} value={zoomPct} oninput={onZoom} />
      <span class="zoom-pct">{zoomPct}%</span>
    </label>
  </div>
  <div class="ruler" bind:this={scrollEl} role="presentation">
    <!-- ruler content -->
    <div class="canvas" style="width:{Math.max(1200, px(Math.max(duration, 30) * 1000) + 200)}px" onclick={onSeekClick} role="presentation">
      {#each Array(Math.ceil(Math.max(duration, 30) / 5) + 1) as _, i}
        <div class="tick" style="left:{px(i * 5000)}px"><span>{formatTimestamp(i * 5000).slice(3, 8)}</span></div>
      {/each}
      <div class="playhead" style="left:{px(currentMs)}px"></div>
      {#each subtitles as c, i (c.id ?? i)}
        <div
          class="cue{(c.id ?? i) === selectedId ? ' selected' : ''}{i === activeIndex ? ' active' : ''}"
          style={cueStyle(c)}
          onpointerdown={(e) => startDrag(e, i, 'move')}
          onpointermove={onPointerMove}
          onpointerup={endDrag}
          onpointercancel={endDrag}
          role="button"
          tabindex="0"
          title={c.text}
        >
          <div class="handle left" onpointerdown={(e) => startDrag(e, i, 'start')} onpointermove={onPointerMove} onpointerup={endDrag} role="presentation"></div>
          <span class="cue-text">{c.text || '…'}</span>
          <div class="handle right" onpointerdown={(e) => startDrag(e, i, 'end')} onpointermove={onPointerMove} onpointerup={endDrag} role="presentation"></div>
        </div>
      {/each}
    </div>
  </div>
</div>

<style>
  .sub-timeline { background: #121620; border: 1px solid #2a3244; border-radius: 8px; overflow: hidden; }
  .toolbar { display: flex; align-items: center; gap: 12px; padding: 8px 12px; border-bottom: 1px solid #2a3244; flex-wrap: wrap; }
  .hint { color: #8b95ad; font-size: 12px; flex: 1; }
  .zoom { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #aab4c8; }
  .zoom-pct { min-width: 38px; text-align: right; font-variant-numeric: tabular-nums; color: #e2e8f0; }
  button { background: #2563eb; color: white; border: 0; border-radius: 5px; padding: 5px 10px; cursor: pointer; font-size: 12px; }
  button:hover { background: #1d4ed8; }
  .ruler { overflow-x: auto; position: relative; }
  .canvas { position: relative; height: 92px; background: repeating-linear-gradient(90deg, transparent 0, transparent 49px, #1d2331 50px); }
  .tick { position: absolute; top: 0; bottom: 0; border-left: 1px solid #2d3648; font-size: 10px; color: #6d7891; padding-left: 3px; pointer-events: none; }
  .playhead { position: absolute; top: 0; bottom: 0; width: 2px; background: #f43f5e; pointer-events: none; z-index: 5; }
  .cue { position: absolute; top: 22px; height: 44px; background: #1e40af; border: 1px solid #3b82f6; border-radius: 5px; display: flex; align-items: center; cursor: grab; user-select: none; touch-action: none; overflow: hidden; z-index: 2; }
  .cue.selected { background: #2563eb; border-color: #93c5fd; box-shadow: 0 0 0 1px #93c5fd; z-index: 3; }
  .cue.active { background: #059669; border-color: #6ee7b7; box-shadow: 0 0 10px rgba(16,185,129,0.65); z-index: 4; }
  .cue-text { flex: 1; padding: 0 8px; font-size: 11px; color: white; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .handle { width: 8px; height: 100%; background: #60a5fa; cursor: ew-resize; flex-shrink: 0; }
  .handle.left { border-right: 1px solid #1e3a8a; }
  .handle.right { border-left: 1px solid #1e3a8a; }
</style>

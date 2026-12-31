<script lang="ts">
  import { tick } from 'svelte';
  import { ZOOM_MIN, ZOOM_MAX, ZOOM_STEP, pctToPxPerSec } from '$lib/zoom';

  interface Track { id: string; kind: string; name: string; muted?: boolean; hidden?: boolean }
  interface Clip { id: string; trackId: string; mediaId?: string | null; name: string; timelineStart: number; trimIn: number; trimOut: number; volume?: number }
  interface Media { id: string; originalName: string; kind: string; duration: number; url?: string }

  let {
    tracks = $bindable<Track[]>([]),
    clips = $bindable<Clip[]>([]),
    mediaMap = {},
    duration = 60,
    currentSec = 0,
    selectedClipId = $bindable<string | null>(null),
    t = (k: string) => k,
    onSplit = () => {},
    onDelete = () => {},
    onCopy = () => {},
    onCut = () => {},
    onPaste = () => {},
    onSeek = (_s: number) => {},
    onAddTrack = () => {},
    onEditTrack = (_id: string) => {},
    collapsed = false,
    onToggleCollapse = () => {},
    onEditStart = () => {},
    onEditCommit = () => {},
    onEditCancel = () => {}
  }: {
    tracks: Track[]; clips: Clip[]; mediaMap: Record<string, Media>; duration: number; currentSec: number;
    selectedClipId: string | null; t?: (k: string) => string;
    onSplit?: () => void; onDelete?: () => void; onCopy?: () => void; onCut?: () => void; onPaste?: () => void; onSeek?: (s: number) => void;
    onAddTrack?: (kind: 'video' | 'audio' | 'image' | 'subtitle', name?: string) => void;
    onEditTrack?: (trackId: string) => void;
    collapsed?: boolean;
    onToggleCollapse?: () => void;
    onEditStart?: () => void;
    onEditCommit?: () => void;
    onEditCancel?: () => void;
  } = $props();

  let drag = $state<{ id: string; mode: 'move' | 'start' | 'end'; originX: number; origStart: number; origIn: number; origOut: number; origTrackId: string; moved: boolean } | null>(null);
  let addTrackMenu = $state(false);
  /** Zoom propio de esta timeline (porcentaje 10–200, independiente del de subtítulos). */
  let zoomPct = $state(100);
  let scrollEl = $state<HTMLDivElement | null>(null);
  const pxPerSec = $derived(pctToPxPerSec(zoomPct));

  function px(sec: number) { return sec * pxPerSec; }
  function clipDur(c: Clip) { return Math.max(0.1, c.trimOut - c.trimIn); }

  /** Cambia el zoom anclando el playhead a su posición actual en pantalla (no hace scroll aleatorio). */
  async function onZoom(e: Event) {
    const newPct = Number((e.currentTarget as HTMLInputElement).value);
    const el = scrollEl;
    if (!el) { zoomPct = newPct; return; }
    const anchorX = currentSec * pxPerSec - el.scrollLeft;
    zoomPct = newPct;
    await tick();
    el.scrollLeft = Math.max(0, currentSec * pxPerSec - anchorX);
  }

  function startDrag(e: PointerEvent, clip: Clip, mode: 'move' | 'start' | 'end') {
    e.stopPropagation();
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    selectedClipId = clip.id;
    onEditStart(); // captura el estado previo para undo (se confirma solo si hubo cambio real)
    drag = { id: clip.id, mode, originX: e.clientX, origStart: clip.timelineStart, origIn: clip.trimIn, origOut: clip.trimOut, origTrackId: clip.trackId, moved: false };
  }

  function onPointerMove(e: PointerEvent) {
    if (!drag) return;
    const clip = clips.find((c) => c.id === drag!.id);
    if (!clip) return;
    const ds = (e.clientX - drag.originX) / pxPerSec;
    if (drag.mode === 'move') clip.timelineStart = Math.max(0, drag.origStart + ds);
    else if (drag.mode === 'start') {
      const offset = Math.min(clipDur(clip) - 0.1, drag.origIn + ds);
      clip.trimIn = Math.max(0, offset);
      clip.timelineStart = drag.origStart + (clip.trimIn - drag.origIn);
    } else {
      clip.trimOut = Math.max(clip.trimIn + 0.1, drag.origOut + ds);
    }
    if (ds !== 0) drag.moved = true;
    clips = [...clips];
  }

  function endDrag(e: PointerEvent) {
    if (!drag) return;
    const id = drag.id;
    const clip = clips.find((c) => c.id === id);
    const wasMoved = drag.moved;
    drag = null;
    if (clip) {
      const track = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-track-id]')?.getAttribute('data-track-id');
      const trackChanged = !!track && track !== clip.trackId;
      if (trackChanged) clip.trackId = track!;
      fetch(`/api/clips/${id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ trackId: clip.trackId, timelineStart: clip.timelineStart, trimIn: clip.trimIn, trimOut: clip.trimOut })
      }).catch(() => {});
      if (wasMoved || trackChanged) onEditCommit();
      else onEditCancel();
    } else {
      onEditCancel();
    }
  }

  function toggleTrack(track: Track, field: 'muted' | 'hidden') {
    onEditStart();
    track[field] = !track[field];
    tracks = [...tracks];
    fetch(`/api/tracks/${track.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ [field]: track[field] })
    }).catch(() => {});
    onEditCommit();
  }

  function changeVolume(clip: Clip, e: Event) {
    onEditStart();
    clip.volume = Number((e.currentTarget as HTMLInputElement).value);
    clips = [...clips];
    fetch(`/api/clips/${clip.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ volume: clip.volume })
    }).catch(() => {});
    onEditCommit();
  }
</script>

<div class="track-timeline">
  <div class="toolbar">
    <div class="actions">
      <button class="collapse-btn" onclick={onToggleCollapse} title={collapsed ? 'Mostrar pistas' : 'Ocultar pistas'} aria-expanded={!collapsed}>{collapsed ? '▸' : '▾'}</button>
      <div class="add-track-wrap">
        <button onclick={() => (addTrackMenu = !addTrackMenu)} title="Añadir una nueva pista">+ {t('addTrack')}</button>
        {#if addTrackMenu}
          <div class="add-track-menu" role="menu">
            <button role="menuitem" onclick={() => { onAddTrack?.('video'); addTrackMenu = false; }}>🎬 Video (V1, V2…)</button>
            <button role="menuitem" onclick={() => { onAddTrack?.('audio'); addTrackMenu = false; }}>🔊 Audio (A1, A2…)</button>
            <button role="menuitem" onclick={() => { onAddTrack?.('image'); addTrackMenu = false; }}>🖼 Imagen (I1, I2…)</button>
            <button role="menuitem" onclick={() => { onAddTrack?.('subtitle'); addTrackMenu = false; }}>📝 Subtítulos (SRT)</button>
          </div>
        {/if}
      </div>
      <button onclick={onSplit} title="Dividir en el playhead">✂ {t('split')}</button>
      <button onclick={onCopy}>{t('copy')}</button>
      <button onclick={onCut}>{t('cut')}</button>
      <button onclick={onPaste}>{t('paste')}</button>
      <button class="danger" onclick={onDelete}>{t('delete')}</button>
    </div>
    <label class="zoom">{t('zoom')} <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={ZOOM_STEP} value={zoomPct} oninput={onZoom} /> <span class="zoom-pct">{zoomPct}%</span></label>
  </div>
  {#if !collapsed}
  <div class="tracks-scroll" bind:this={scrollEl}>
    <div class="inner" style="width:{Math.max(1200, px(Math.max(duration, 30)) + 200)}px">
      <div class="ruler" onclick={(e) => onSeek((e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerSec)} role="presentation">
        {#each Array(Math.ceil(Math.max(duration, 30) / 5) + 1) as _, i}
          <div class="tick" style="left:{px(i * 5)}px">{i * 5}s</div>
        {/each}
      </div>
      {#each tracks as track (track.id)}
        <div class="track-row" data-track-id={track.id}>
          <div class="track-label">
            <span class="badge {track.kind}">{track.kind === 'subtitle' ? 'SRT' : track.kind[0].toUpperCase()}</span>
            <span class="track-name" title={track.name}>{track.name}</span>
            {#if track.kind !== 'subtitle'}
              <button class="tbtn{track.muted ? ' off' : ''}" onclick={() => toggleTrack(track, 'muted')} title={track.muted ? 'Activar audio' : 'Silenciar pista'}>{track.muted ? '🔇' : '🔊'}</button>
            {/if}
            {#if track.kind === 'video' || track.kind === 'image'}
              <button class="tbtn{track.hidden ? ' off' : ''}" onclick={() => toggleTrack(track, 'hidden')} title={track.hidden ? 'Mostrar pista' : 'Ocultar pista'}>{track.hidden ? '🙈' : '👁'}</button>
            {/if}
            <button class="tbtn" onclick={() => onEditTrack?.(track.id)} title="Editar pista">⚙️</button>
          </div>
          <div class="track-lane" data-track-id={track.id}>
            {#each clips.filter((c) => c.trackId === track.id) as clip (clip.id)}
              <div
                class="clip {track.kind}{clip.id === selectedClipId ? ' selected' : ''}{track.muted || track.hidden ? ' dimmed' : ''}"
                style="left:{px(clip.timelineStart)}px;width:{Math.max(16, px(clipDur(clip)))}px"
                onpointerdown={(e) => startDrag(e, clip, 'move')}
                onpointermove={onPointerMove}
                onpointerup={endDrag}
                onpointercancel={() => (drag = null)}
                role="button"
                tabindex="0"
                title={`${clip.name} (${clip.timelineStart.toFixed(1)}s → ${(clip.timelineStart + clipDur(clip)).toFixed(1)}s)`}
              >
                <div class="handle left" onpointerdown={(e) => startDrag(e, clip, 'start')} onpointermove={onPointerMove} onpointerup={endDrag} role="presentation"></div>
                <span>{clip.mediaId ? mediaMap[clip.mediaId]?.originalName || clip.name : clip.name}</span>
                {#if (track.kind === 'video' || track.kind === 'audio') && px(clipDur(clip)) > 90}
                  <input
                    class="clip-vol"
                    type="range" min="0" max="1" step="0.05"
                    value={clip.volume ?? 1}
                    title={`Volumen: ${Math.round((clip.volume ?? 1) * 100)}%`}
                    onpointerdown={(e) => e.stopPropagation()}
                    onchange={(e) => changeVolume(clip, e)}
                  />
                {/if}
                <div class="handle right" onpointerdown={(e) => startDrag(e, clip, 'end')} onpointermove={onPointerMove} onpointerup={endDrag} role="presentation"></div>
              </div>
            {/each}
          </div>
        </div>
      {/each}
      <div class="playhead" style="left:{170 + px(currentSec)}px"></div>
    </div>
  </div>
  {/if}
</div>

<style>
  .track-timeline { background: #121620; border: 1px solid #2a3244; border-radius: 8px; overflow: hidden; }
  .toolbar { display: flex; justify-content: space-between; align-items: center; padding: 8px 12px; border-bottom: 1px solid #2a3244; }
  .add-track-wrap { position: relative; }
  .add-track-menu { position: absolute; top: 100%; left: 0; z-index: 20; background: #0f131b; border: 1px solid #2a3244; border-radius: 6px; padding: 4px; display: flex; flex-direction: column; gap: 2px; min-width: 170px; box-shadow: 0 8px 24px #000a; }
  .add-track-menu button { text-align: left; white-space: nowrap; }
  .actions { display: flex; gap: 6px; align-items: center; }
  .collapse-btn { padding: 5px 9px !important; font-size: 13px !important; line-height: 1; }
  button { background: #273247; color: #e2e8f0; border: 1px solid #3b4760; border-radius: 5px; padding: 5px 9px; cursor: pointer; font-size: 12px; }
  button:hover { background: #334155; }
  button.danger:hover { background: #7f1d1d; border-color: #ef4444; }
  .zoom { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #aab4c8; }
  .zoom-pct { min-width: 38px; text-align: right; font-variant-numeric: tabular-nums; color: #e2e8f0; }
  .tracks-scroll { overflow: auto; max-height: 340px; position: relative; }
  .inner { position: relative; min-height: 100%; }
  .ruler { height: 26px; margin-left: 170px; position: relative; background: #0f131b; border-bottom: 1px solid #2a3244; cursor: pointer; }
  .tick { position: absolute; top: 0; font-size: 10px; color: #6d7891; border-left: 1px solid #2d3648; padding-left: 3px; height: 100%; }
  .track-row { display: flex; height: 54px; border-bottom: 1px solid #222a3a; }
  .track-label { width: 170px; flex-shrink: 0; padding: 8px 8px; background: #171c28; border-right: 1px solid #2a3244; font-size: 12px; display: flex; align-items: center; gap: 5px; color: #cbd5e1; }
  .track-name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .tbtn { padding: 1px 3px !important; font-size: 11px !important; background: transparent !important; border-color: transparent !important; }
  .tbtn.off { opacity: 0.55; }
  .clip.dimmed { opacity: 0.45; }
  .clip-vol { width: 44px; flex-shrink: 0; height: 14px; margin: 0 3px; cursor: pointer; accent-color: #fff; }
  .badge { font-size: 10px; padding: 2px 5px; border-radius: 3px; background: #334155; color: #fff; font-weight: 600; }
  .badge.video { background: #2563eb; }
  .badge.audio { background: #059669; }
  .badge.image { background: #d97706; }
  .badge.subtitle { background: #7c3aed; }
  .track-lane { flex: 1; position: relative; }
  .clip { position: absolute; top: 7px; height: 40px; border-radius: 5px; display: flex; align-items: center; cursor: grab; user-select: none; touch-action: none; overflow: hidden; font-size: 11px; color: white; border: 1px solid transparent; }
  .clip.video { background: #1d4ed8; border-color: #3b82f6; }
  .clip.audio { background: #047857; border-color: #10b981; }
  .clip.image { background: #b45309; border-color: #f59e0b; }
  .clip.selected { box-shadow: 0 0 0 2px #fff; z-index: 3; }
  .clip span { flex: 1; padding: 0 6px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; pointer-events: none; }
  .handle { width: 7px; height: 100%; cursor: ew-resize; background: rgba(255,255,255,0.25); flex-shrink: 0; }
  .playhead { position: absolute; top: 0; bottom: 0; width: 2px; background: #f43f5e; pointer-events: none; z-index: 6; }
</style>

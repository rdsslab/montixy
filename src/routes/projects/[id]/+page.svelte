<script lang="ts">
  import { onMount, onDestroy, tick } from 'svelte';
  import { lang, t } from '$lib/i18n';
  import { parseSrt, toSrt, formatTimestamp, type SubtitleCue } from '$lib/srt';
  import SubtitleTimeline from '$lib/components/SubtitleTimeline.svelte';
  import TrackTimeline from '$lib/components/TrackTimeline.svelte';
  import AIServices from '$lib/components/AIServices.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
  const projectId = $derived(data.projectId as string);

  interface Track { id: string; kind: 'video' | 'audio' | 'image' | 'subtitle'; name: string; muted: boolean; hidden: boolean }
  interface Clip { id: string; trackId: string; mediaId: string | null; name: string; timelineStart: number; trimIn: number; trimOut: number; volume: number; opacity: number }
  interface Media { id: string; originalName: string; kind: string; duration: number; size: number; width: number | null; height: number | null; url: string; playbackUrl: string; proxyUrl: string | null; proxyStatus: string; previewUrl: string | null }
  interface ExportJob { id: string; preset: string; format: string; status: string; progress: number; downloadUrl: string | null; error: string | null }
  interface Project { id: string; name: string; title: string; description: string; tags: string[] | string; thumbnailPath: string | null; thumbnailUrl: string | null; duration: number; fps: number; width: number; height: number }

  let project = $state<Project | null>(null);
  let tracks = $state<Track[]>([]);
  let clips = $state<Clip[]>([]);
  let media = $state<Media[]>([]);
  let subtitles = $state<SubtitleCue[]>([]);
  let exports = $state<ExportJob[]>([]);
  let presets = $state<{ id: string; label: string; description: string; format: string }[]>([]);

  /** Autoguardado de subtítulos (debounce). `lastSavedKey` guarda el estado persistido para
   *  no volver a guardar lo que ya está en el servidor (evita bucles con la respuesta del PUT). */
  let saveStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
  let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  let lastSavedKey = '';
  let autoSaveReady = false;
  function subtitlesKey(list: SubtitleCue[]): string {
    return JSON.stringify(list.map((s) => [s.id ?? '', s.startMs, s.endMs, s.text]));
  }

  /** Undo/redo por snapshots del contenido editable. Se persiste vía POST /restore + load(). */
  type Snap = {
    tracks: { id: string; kind: string; name: string; muted?: boolean; hidden?: boolean; position: number }[];
    clips: { id?: string; trackId: string; mediaId: string | null; name: string; timelineStart: number; trimIn: number; trimOut: number; volume?: number; opacity?: number }[];
    subtitles: { startMs: number; endMs: number; text: string; order: number }[];
  };
  let undoStack = $state<Snap[]>([]);
  let redoStack = $state<Snap[]>([]);
  let busyRestore = $state(false);
  const MAX_HISTORY = 50;

  let tab = $state<'editor' | 'metadata' | 'export' | 'ai'>('editor');
  let currentSec = $state(0);
  let playing = $state(false);
  let selectedClipId = $state<string | null>(null);
  let clipboard = $state<{ clip: Clip; cut: boolean } | null>(null);
  let selectedTrackId = $state('');
  let preset = $state('yt-1080p');
  let msg = $state('');
  let err = $state('');
  let videoEl = $state<HTMLVideoElement | null>(null);
  let audioMap = $state<Record<string, HTMLAudioElement>>({});
  /** Src efectivamente cargado en <video>; se invalida en el mismo render en que cambia videoSrc. */
  let readySrc = $state('');
  let rafId = 0;
  let srtFileInput = $state<HTMLInputElement | null>(null);
  let mediaFileInput = $state<HTMLInputElement | null>(null);
  let thumbFileInput = $state<HTMLInputElement | null>(null);
  let srtText = $state('');
  /** Secciones colapsables de la pestaña editor (persisten en localStorage). */
  let timelineCollapsed = $state(false);
  let subtitlesCollapsed = $state(false);
  /** Modal de la biblioteca de medios. */
  let mediaModal = $state(false);
  /** Progreso de la subida de medios (XHR) y aviso dentro del modal. */
  let upload = $state<{ active: boolean; loaded: number; total: number; count: number } | null>(null);
  let uploadMsg = $state<{ text: string; kind: 'info' | 'warn' } | null>(null);
  /** Medio cuya pista destino se está eligiendo. `style` posiciona el picker con `fixed`
   *  (escapa del `overflow` de .media-list, que antes lo recortaba). */
  let mediaPicker = $state<{ m: Media; style: string } | null>(null);
  /** Modal de edición de pista. */
  let editingTrack = $state<Track | null>(null);
  let trackForm = $state<{ name: string; kind: Track['kind']; muted: boolean; hidden: boolean }>({ name: '', kind: 'video', muted: false, hidden: false });

  /** Generación de un audio único desde los subtítulos (TTS respetando tiempos). */
  interface TtsAdj { index: number; text: string; startMs: number; endMs: number; generatedMs: number; windowMs: number; speed: number }
  interface TtsResult { dataUrl: string; mimeType: string; filename: string; size: number; durationMs: number; cueCount: number; adjustments: TtsAdj[] }
  let ttsEnabled = $state(false);
  let ttsBusy = $state(false);
  let ttsDone = $state(0);
  let ttsTotal = $state(0);
  let ttsError = $state('');
  let ttsResult = $state<TtsResult | null>(null);
  let ttsAdding = $state(false);
  let ttsPollTimer: ReturnType<typeof setInterval> | null = null;
  /** Modal de parámetros de la generación de audio + formulario. */
  let ttsModal = $state(false);
  let ttsVoice = $state('');
  let ttsLang = $state('');
  let ttsSpeed = $state<number | ''>('');
  let ttsPct = $derived(ttsTotal > 0 ? Math.min(100, Math.round((ttsDone / ttsTotal) * 100)) : 0);

  let currentMs = $derived(Math.round(currentSec * 1000));
  let mediaMap = $derived(Object.fromEntries(media.map((m) => [m.id, m])) as Record<string, Media>);
  let trackById = $derived(Object.fromEntries(tracks.map((tr) => [tr.id, tr])) as Record<string, Track>);
  function activeOn(c: Clip) {
    const dur = c.trimOut - c.trimIn;
    return dur > 0 && c.timelineStart <= currentSec && currentSec < c.timelineStart + dur;
  }
  let activeVideo = $derived.by(() => {
    const vids = tracks.filter((tr) => tr.kind === 'video' && !tr.hidden);
    for (let i = vids.length - 1; i >= 0; i--) {
      const c = clips.find((c) => c.trackId === vids[i].id && activeOn(c));
      if (c?.mediaId && mediaMap[c.mediaId]) return { clip: c, media: mediaMap[c.mediaId], track: vids[i] };
    }
    return null;
  });
  let videoSrc = $derived(activeVideo?.media.playbackUrl || activeVideo?.media.url || '');
  /** Pistas de audio activas: clips de audio y vídeos ocultos (su imagen no se muestra, pero sí su sonido). */
  let activeAudio = $derived.by(() => clips
    .filter((c) => c.mediaId && activeOn(c) && !trackById[c.trackId]?.muted)
    .filter((c) => {
      const k = trackById[c.trackId]?.kind;
      return k === 'audio' || (k === 'video' && trackById[c.trackId]?.hidden);
    })
    .map((c) => ({ clip: c, media: mediaMap[c.mediaId!] }))
    .filter((x) => Boolean(x.media)));
  let activeImages = $derived.by(() => clips.filter((c) => trackById[c.trackId]?.kind === 'image' && !trackById[c.trackId]?.hidden && activeOn(c) && c.mediaId).map((c) => mediaMap[c.mediaId!]).filter(Boolean));
  let activeCue = $derived(subtitles.find((s) => s.startMs <= currentMs && currentMs <= s.endMs));
  // La duración la marca el tope de los clips reales (no project.duration, que puede
  // quedar obsoleto al borrar/mover clips). Así la barra de progreso refleja el video real.
  let duration = $derived(clips.reduce((max, c) => Math.max(max, c.timelineStart + (c.trimOut - c.trimIn)), 0));

  async function load() {
    err = '';
    const res = await fetch(`/api/projects/${projectId}`);
    if (!res.ok) { err = 'No se pudo cargar el proyecto'; return; }
    const d = await res.json();
    project = d.project;
    tracks = d.tracks;
    clips = d.clips;
    media = d.media;
    subtitles = d.subtitles.map((s: SubtitleCue) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, text: s.text }));
    lastSavedKey = subtitlesKey(subtitles);
    autoSaveReady = true;
    exports = d.exports;
    if (!selectedTrackId && tracks.length) selectedTrackId = tracks[0].id;
    if (media.some((m) => m.proxyStatus === 'queued' || m.proxyStatus === 'running')) pollProxies();
  }

  onMount(async () => {
    await load();
    const r = await fetch('/api/presets');
    if (r.ok) presets = await r.json();
    if (typeof localStorage !== 'undefined') {
      timelineCollapsed = localStorage.getItem('ve_timeline_collapsed') === '1';
      subtitlesCollapsed = localStorage.getItem('ve_subtitles_collapsed') === '1';
    }
  });

  function toggleTimeline() {
    timelineCollapsed = !timelineCollapsed;
    if (typeof localStorage !== 'undefined') localStorage.setItem('ve_timeline_collapsed', timelineCollapsed ? '1' : '0');
  }

  function toggleSubtitles() {
    subtitlesCollapsed = !subtitlesCollapsed;
    if (typeof localStorage !== 'undefined') localStorage.setItem('ve_subtitles_collapsed', subtitlesCollapsed ? '1' : '0');
  }

  // El <video> es persistente: solo cambia src cuando cambia el clip activo y
  // hace seek únicamente si hay deriva, para no recargar ni bloquear el decodificador.
  // readySrc solo coincide con videoSrc tras loadedmetadata: durante el intercambio
  // de src no se hace seek ni se usa el reloj del vídeo (aún corresponde al clip viejo).
  $effect(() => {
    const v = videoEl;
    const av = activeVideo;
    if (!v || !av?.media || readySrc !== videoSrc) return;
    const pos = av.clip.trimIn + Math.max(0, currentSec - av.clip.timelineStart);
    const maxPos = Math.min(av.clip.trimOut, (v.duration || av.clip.trimOut) - 0.05);
    const want = Math.min(Math.max(pos, av.clip.trimIn), Math.max(av.clip.trimIn, maxPos));
    if (Math.abs(v.currentTime - want) > 0.6) v.currentTime = want;
    const vol = av.clip.volume ?? 1;
    if (Math.abs(v.volume - vol) > 0.01) v.volume = Math.max(0, Math.min(1, vol));
    v.muted = Boolean(av.track.muted);
    if (playing && v.paused) v.play().catch(() => {});
    if (!playing && !v.paused) v.pause();
  });

  // Mezcla multipista: un <audio> por clip de audio activo, sincronizado con el playhead.
  $effect(() => {
    const sec = currentSec;
    const isPlaying = playing;
    for (const ac of activeAudio) {
      const a = audioMap[ac.clip.id];
      if (!a) continue;
      const want = ac.clip.trimIn + Math.max(0, sec - ac.clip.timelineStart);
      if (a.readyState >= 1 && Math.abs(a.currentTime - want) > 0.6) a.currentTime = want;
      const vol = Math.max(0, Math.min(1, ac.clip.volume ?? 1));
      if (Math.abs(a.volume - vol) > 0.01) a.volume = vol;
      a.muted = false;
      if (isPlaying && a.paused) a.play().catch(() => {});
      if (!isPlaying && !a.paused) a.pause();
    }
  });

  let lastTick = 0;
  function loop(ts: number) {
    if (!playing) { lastTick = 0; return; }
    const v = videoEl;
    const av = activeVideo;
    // 1) Avance suave y monótono por reloj de pared: la barra se mueve cada frame
    //    sin saltos hacia atrás (el playhead nunca retrocede durante la reproducción).
    if (lastTick) currentSec = Math.min(duration, currentSec + (ts - lastTick) / 1000);
    lastTick = ts;
    // 2) El reloj del vídeo NO manda por frame (eso causaba tirones al conmutar entre
    //    relojes); solo corrige cuando la deriva acumulado es grande (>0,3 s), lo que
    //    acota la deriva en vídeos largos sin introducir micro-saltos.
    const videoSynced = av && v && readySrc === videoSrc && !v.paused && !v.seeking && (v.currentTime - av.clip.trimIn) > 0.2;
    if (videoSynced) {
      const t = av.clip.timelineStart + Math.max(0, v.currentTime - av.clip.trimIn);
      if (t >= av.clip.timelineStart && Math.abs(t - currentSec) > 0.3) currentSec = Math.min(duration, t);
    }
    if (currentSec >= duration) { togglePlay(); return; }
    requestAnimationFrame(loop);
  }

  function pauseAll() {
    videoEl?.pause();
    for (const a of Object.values(audioMap)) a?.pause();
  }

  /** Debe llamarse desde un gesto del usuario (click) para no ser bloqueado por autoplay. */
  function togglePlay() {
    if (playing) { playing = false; pauseAll(); return; }
    if (currentSec >= duration - 0.05) currentSec = 0;
    playing = true;
    const v = videoEl;
    const av = activeVideo;
    if (v && av?.media && readySrc === videoSrc) {
      const want = Math.min(av.clip.trimIn + Math.max(0, currentSec - av.clip.timelineStart), Math.max(0, (v.duration || av.clip.trimOut) - 0.05));
      if (Math.abs(v.currentTime - want) > 0.3) v.currentTime = want;
      v.volume = Math.max(0, Math.min(1, av.clip.volume ?? 1));
      v.muted = Boolean(av.track.muted);
      v.play().catch(() => {});
    }
    for (const ac of activeAudio) {
      const a = audioMap[ac.clip.id];
      if (!a) continue;
      const want = ac.clip.trimIn + Math.max(0, currentSec - ac.clip.timelineStart);
      if (a.readyState >= 1 && Math.abs(a.currentTime - want) > 0.3) a.currentTime = want;
      a.volume = Math.max(0, Math.min(1, ac.clip.volume ?? 1));
      a.play().catch(() => {});
    }
    lastTick = 0;
    requestAnimationFrame(loop);
  }
  function seek(sec: number) { currentSec = Math.max(0, Math.min(duration, sec)); }

  function flash(text: string) { msg = text; setTimeout(() => (msg = ''), 2500); }

  async function saveSubtitles() {
    if (autoSaveTimer) { clearTimeout(autoSaveTimer); autoSaveTimer = null; }
    saveStatus = 'saving';
    const res = await fetch(`/api/projects/${projectId}/subtitles`, {
      method: 'PUT', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ subtitles })
    });
    if (res.ok) {
      const d = await res.json();
      subtitles = d.subtitles.map((s: SubtitleCue) => ({ id: s.id, startMs: s.startMs, endMs: s.endMs, text: s.text }));
      lastSavedKey = subtitlesKey(subtitles);
      saveStatus = 'saved';
      setTimeout(() => { if (saveStatus === 'saved') saveStatus = 'idle'; }, 2000);
    } else {
      saveStatus = 'error';
      err = (await res.json().catch(() => ({}))).error || 'Error';
    }
    return res.ok;
  }

  function scheduleAutoSave() {
    if (!autoSaveReady) return;
    if (autoSaveTimer) clearTimeout(autoSaveTimer);
    autoSaveTimer = setTimeout(() => {
      autoSaveTimer = null;
      if (subtitlesKey(subtitles) !== lastSavedKey) saveSubtitles();
    }, 800);
  }

  // Autoguardado: guarda ~0,8 s después del último cambio de subtítulos (si difiere del servidor).
  $effect(() => {
    const key = subtitlesKey(subtitles);
    if (!autoSaveReady || key === lastSavedKey) return;
    scheduleAutoSave();
  });

  /** Snapshot del contenido editable (con ids, para remapear en el restore). */
  function snapshot(): Snap {
    return {
      tracks: tracks.map((t, i) => ({ id: t.id, kind: t.kind, name: t.name, muted: t.muted, hidden: t.hidden, position: i })),
      clips: clips.map((c) => ({ id: c.id, trackId: c.trackId, mediaId: c.mediaId, name: c.name, timelineStart: c.timelineStart, trimIn: c.trimIn, trimOut: c.trimOut, volume: c.volume, opacity: c.opacity })),
      subtitles: subtitles.map((s, i) => ({ startMs: s.startMs, endMs: s.endMs, text: s.text, order: i }))
    };
  }

  /** Llama ANTES de cada mutación: guarda el estado previo en undoStack y limpia redo. */
  function pushHistory() {
    undoStack.push(snapshot());
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
  }

  /** Edición diferida (drag/mute en TrackTimeline): captura al inicio y confirma al soltar
   *  solo si hubo cambio real, para no llenar el undo con pasos vacíos al clicar para seleccionar. */
  let pendingSnap: Snap | null = null;
  function editStart() { pendingSnap = snapshot(); }
  function editCommit() {
    if (!pendingSnap) return;
    undoStack.push(pendingSnap);
    if (undoStack.length > MAX_HISTORY) undoStack.shift();
    redoStack = [];
    pendingSnap = null;
  }
  function editCancel() { pendingSnap = null; }

  /** Atajos de teclado (solo en la pestaña editor, sin modales abiertos ni mientras se escribe).
   *  Espacio=play/pausa · ←/→=±1s · J/L=±5s · K=pausa · Supr=borrar clip · Ctrl+Z/Y=deshacer/rehacer. */
  function onKeydown(e: KeyboardEvent) {
    if (tab !== 'editor' || mediaModal || editingTrack) return;
    const el = e.target as HTMLElement | null;
    if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey) {
      const k = e.key.toLowerCase();
      if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      else if (k === 'y') { e.preventDefault(); redo(); }
      return;
    }
    switch (e.key) {
      case ' ': e.preventDefault(); togglePlay(); break;
      case 'ArrowLeft': e.preventDefault(); seek(currentSec - 1); break;
      case 'ArrowRight': e.preventDefault(); seek(currentSec + 1); break;
      case 'j': case 'J': e.preventDefault(); seek(currentSec - 5); break;
      case 'l': case 'L': e.preventDefault(); seek(currentSec + 5); break;
      case 'k': case 'K': e.preventDefault(); if (playing) togglePlay(); break;
      case 'Delete': case 'Backspace': e.preventDefault(); if (selectedClipId) deleteClip(); break;
    }
  }

  async function applySnapshot(snap: Snap) {
    const res = await fetch(`/api/projects/${projectId}/restore`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(snap)
    });
    if (res.ok) await load();
    else err = (await res.json().catch(() => ({}))).error || 'No se pudo deshacer';
  }

  async function undo() {
    if (!undoStack.length || busyRestore) return;
    busyRestore = true;
    try {
      const snap = undoStack.pop()!;
      redoStack.push(snapshot());
      if (redoStack.length > MAX_HISTORY) redoStack.shift();
      await applySnapshot(snap);
    } finally { busyRestore = false; }
  }

  async function redo() {
    if (!redoStack.length || busyRestore) return;
    busyRestore = true;
    try {
      const snap = redoStack.pop()!;
      undoStack.push(snapshot());
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      await applySnapshot(snap);
    } finally { busyRestore = false; }
  }

  async function saveMetadata() {
    if (!project) return;
    const res = await fetch(`/api/projects/${projectId}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: project.name, title: project.title, description: project.description,
        tags: typeof project.tags === 'string' ? project.tags.split(',').map((s) => s.trim()).filter(Boolean) : project.tags
      })
    });
    if (res.ok) flash(t('saved', $lang));
  }

  async function importSrtText(content: string): Promise<number> {
    const cues = parseSrt(content);
    if (!cues.length) { err = 'SRT vacío o inválido'; return 0; }
    pushHistory();
    subtitles = cues;
    await saveSubtitles();
    return cues.length;
  }

  async function onSrtFile(e: Event) {
    // Capturar la referencia ANTES del await: tras un await, e.currentTarget ya es null.
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    await importSrtText(await file.text());
    input.value = '';
  }

  function downloadSrt() {
    const blob = new Blob([toSrt(subtitles)], { type: 'application/x-subrip;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `${project?.name || 'subtitulos'}.srt`; a.click();
    URL.revokeObjectURL(url);
  }

  // --- Audio desde subtítulos (TTS respetando tiempos) ---
  async function checkTtsEnabled() {
    try {
      const res = await fetch('/api/services');
      if (res.ok) ttsEnabled = Boolean((await res.json()).tts?.enabled);
    } catch { /* sin servicio disponible */ }
  }

  function openTtsModal() {
    ttsError = '';
    ttsModal = true;
  }

  function confirmTtsGeneration() {
    ttsModal = false;
    void generateSubtitleAudio();
  }

  async function generateSubtitleAudio() {
    ttsError = ''; ttsResult = null; ttsBusy = true; ttsDone = 0; ttsTotal = 0;
    const body: Record<string, unknown> = {};
    if (ttsVoice) body.voice = ttsVoice;
    if (ttsLang) body.language = ttsLang;
    if (ttsSpeed !== '') body.speed = Number(ttsSpeed);
    try {
      const res = await fetch(`/api/projects/${projectId}/tts`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
      });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { ttsError = j.error || 'Error al iniciar la generación'; ttsBusy = false; return; }
      ttsTotal = j.total || 0;
      pollTtsJob(j.jobId);
    } catch {
      ttsError = 'No se pudo iniciar la generación'; ttsBusy = false;
    }
  }

  function pollTtsJob(jobId: string) {
    stopTtsPoll();
    ttsPollTimer = setInterval(async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/tts?jobId=${encodeURIComponent(jobId)}`);
        const j = await res.json().catch(() => ({}));
        if (!res.ok) { ttsError = j.error || 'Error consultando el trabajo'; stopTtsPoll(); ttsBusy = false; return; }
        ttsDone = j.done || 0;
        if (j.total) ttsTotal = j.total;
        if (j.status === 'done') { ttsResult = j.result; stopTtsPoll(); ttsBusy = false; }
        else if (j.status === 'error') { ttsError = j.error || 'Error generando el audio'; stopTtsPoll(); ttsBusy = false; }
      } catch { /* se reintenta en el siguiente intervalo */ }
    }, 1000);
  }

  function stopTtsPoll() {
    if (ttsPollTimer) { clearInterval(ttsPollTimer); ttsPollTimer = null; }
  }

  function downloadTts() {
    if (!ttsResult) return;
    const result = ttsResult;
    fetch(result.dataUrl).then((r) => r.blob()).then((blob) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = result.filename; a.click();
      URL.revokeObjectURL(url);
    }).catch(() => { ttsError = 'No se pudo descargar el audio'; });
  }

  async function addTtsToMedia() {
    if (!ttsResult) return;
    ttsAdding = true; ttsError = '';
    try {
      const blob = await (await fetch(ttsResult.dataUrl)).blob();
      const form = new FormData();
      form.append('files', blob, ttsResult.filename);
      const res = await fetch('/api/media', { method: 'POST', body: form });
      if (res.ok) {
        flash('Audio agregado a medios');
        const m = await fetch('/api/media');
        if (m.ok) media = await m.json();
      } else ttsError = (await res.json().catch(() => ({}))).error || 'Error al agregar a medios';
    } catch { ttsError = 'Error al agregar a medios'; }
    finally { ttsAdding = false; }
  }

  onMount(() => { void checkTtsEnabled(); });
  onDestroy(stopTtsPoll);

  // Sube con progreso (XHR.upload.onprogress; fetch no expone progreso de subida).
  function uploadFiles(newFiles: File[], dupeText: string) {
    const form = new FormData();
    for (const f of newFiles) form.append('files', f);
    const total = newFiles.reduce((a, f) => a + f.size, 0);
    upload = { active: true, loaded: 0, total, count: newFiles.length };
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/media');
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) upload = { active: true, loaded: ev.loaded, total: ev.total || total, count: newFiles.length };
    };
    const finish = (fn: () => void) => { upload = null; fn(); };
    xhr.onload = () => finish(() => {
      if (xhr.status >= 200 && xhr.status < 300) {
        let payload: { media?: Media[]; duplicates?: { name: string; matchedName: string }[] } = {};
        try { payload = JSON.parse(xhr.responseText); } catch { /* respuesta no JSON */ }
        const created = payload.media || [];
        const serverDupes = payload.duplicates || [];
        media = [...created, ...media];
        if (created.some((m) => m.proxyStatus === 'queued' || m.proxyStatus === 'running')) pollProxies();
        const parts: string[] = [];
        if (dupeText) parts.push(dupeText);
        if (serverDupes.length) parts.push(`Duplicados de contenido (omitidos): ${serverDupes.map((d) => d.name).join(', ')}`);
        if (created.length) parts.push(`${created.length} subido(s)`);
        uploadMsg = { text: parts.join(' · '), kind: (dupeText || serverDupes.length) ? 'warn' : 'info' };
        if (created.length) flash(`+${created.length} ${t('media', $lang)}`);
      } else {
        let msg = 'Error subiendo';
        try { msg = JSON.parse(xhr.responseText).error || msg; } catch { /* ignore */ }
        err = msg;
        if (dupeText) uploadMsg = { text: dupeText, kind: 'warn' };
      }
    });
    xhr.onerror = () => finish(() => { err = 'Error de red subiendo'; });
    xhr.onabort = () => { upload = null; };
    xhr.send(form);
  }

  async function uploadMedia(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const files = Array.from(input.files || []);
    if (!files.length) return;
    err = '';
    input.value = ''; // permite volver a seleccionar los mismos archivos
    // Detección de duplicados por nombre + tamaño contra la biblioteca COMPLETA del
    // servidor (no solo la del proyecto). Un hash de contenido sería más robusto pero
    // demasiado lento en el cliente para videos de varios GB.
    let library: Media[] = media;
    try { const r = await fetch('/api/media'); if (r.ok) library = await r.json(); } catch { /* usa media local */ }
    const existing = new Set(library.map((m) => `${m.originalName}::${m.size}`));
    const fresh: File[] = [];
    const dupes: string[] = [];
    for (const f of files) {
      if (existing.has(`${f.name}::${f.size}`)) dupes.push(f.name);
      else fresh.push(f);
    }
    const dupeText = dupes.length ? `Omitidos (ya subidos): ${dupes.join(', ')}` : '';
    if (fresh.length) uploadFiles(fresh, dupeText);
    else if (dupeText) uploadMsg = { text: dupeText, kind: 'warn' };
  }

  async function addToTrack(m: Media, trackId?: string) {
    const tid = trackId || selectedTrackId;
    if (!tid) return;
    if (m.kind === 'subtitle') {
      // Los SRT no son clips: se importan como subtítulos del proyecto (sección Subtítulos).
      const res = await fetch(`/api/media/${m.id}/file`);
      if (res.ok) {
        const count = await importSrtText(await res.text());
        if (count > 0) flash(`${count} subtítulos importados`);
      }
      return;
    }
    const kind = trackById[tid]?.kind;
    if (kind === 'subtitle' || (kind === 'video' && m.kind !== 'video' && m.kind !== 'image') || (kind === 'audio' && m.kind !== 'audio') || (kind === 'image' && m.kind !== 'image')) {
      err = 'El tipo de medio no coincide con la pista seleccionada';
      return;
    }
    err = '';
    pushHistory();
    const dur = m.duration > 0 ? m.duration : 5;
    const res = await fetch(`/api/projects/${projectId}/clips`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ trackId: tid, mediaId: m.id, timelineStart: currentSec, trimIn: 0, trimOut: dur })
    });
    if (res.ok) { clips = [...clips, await res.json()]; flash('Clip añadido'); }
    else err = (await res.json().catch(() => ({}))).error || 'Error';
  }

  async function addTrack(kind: Track['kind']) {
    pushHistory();
    const res = await fetch(`/api/projects/${projectId}/tracks`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind })
    });
    if (res.ok) { tracks = [...tracks, await res.json()]; }
  }

  /** Modal de edición de pista. */
  function editTrack(id: string) {
    const track = tracks.find((t) => t.id === id);
    if (!track) return;
    trackForm = { name: track.name, kind: track.kind, muted: Boolean(track.muted), hidden: Boolean(track.hidden) };
    editingTrack = track;
  }

  async function saveEditingTrack() {
    const tr = editingTrack;
    if (!tr) return;
    if (!trackForm.name.trim()) { err = 'El nombre no puede estar vacío'; return; }
    pushHistory();
    const res = await fetch(`/api/tracks/${tr.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: trackForm.name.trim(), kind: trackForm.kind, muted: trackForm.muted, hidden: trackForm.hidden })
    });
    if (res.ok) {
      const updated = await res.json();
      tracks = tracks.map((x) => (x.id === tr.id ? updated : x));
      editingTrack = null;
      flash(t('saved', $lang));
    } else {
      err = (await res.json().catch(() => ({}))).error || 'Error';
    }
  }

  async function removeEditingTrack() {
    const tr = editingTrack;
    if (!tr) return;
    if (!confirm(`¿Eliminar la pista "${tr.name}" y todos sus clips?`)) return;
    pushHistory();
    const res = await fetch(`/api/tracks/${tr.id}`, { method: 'DELETE' });
    if (res.ok) {
      tracks = tracks.filter((x) => x.id !== tr.id);
      clips = clips.filter((c) => c.trackId !== tr.id);
      editingTrack = null;
      flash(t('delete', $lang));
    } else {
      err = (await res.json().catch(() => ({}))).error || 'Error';
    }
  }

  /** Abre/cierra el picker de pista destino. Lo posiciona con `fixed` junto al botón ＋
   *  para que no lo recorte el overflow de la lista (bug de lista truncada). */
  function togglePicker(m: Media, e: MouseEvent) {
    if (mediaPicker?.m.id === m.id) { mediaPicker = null; return; }
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const estH = Math.min(56 + tracks.length * 34, 360); // alto aproximado del picker
    const below = (window.innerHeight - r.bottom) >= estH || r.top < estH;
    const right = Math.max(8, window.innerWidth - r.right);
    mediaPicker = {
      m,
      style: below
        ? `top:${r.bottom + 6}px;right:${right}px`
        : `bottom:${window.innerHeight - r.top + 6}px;right:${right}px`
    };
  }

  // Cierra el picker al hacer scroll/redimensionar o clic fuera (mantiene el fixed alineado).
  $effect(() => {
    if (!mediaPicker) return;
    const close = () => { mediaPicker = null; };
    const onDown = (ev: MouseEvent) => {
      const el = ev.target as HTMLElement;
      if (el.closest('.media-track-picker')) return;                 // clic dentro del picker
      if (el.closest('button[title="Elegir pista destino"]')) return; // clic en un ＋ (lo gestiona togglePicker)
      close();
    };
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    const timer = setTimeout(() => document.addEventListener('mousedown', onDown), 0);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      document.removeEventListener('mousedown', onDown);
    };
  });

  function selectedClip(): Clip | null { return clips.find((c) => c.id === selectedClipId) || null; }

  function copyClip(cut = false) {
    const c = selectedClip();
    if (!c) return;
    clipboard = { clip: { ...c }, cut };
    if (cut) deleteClip();
    flash(cut ? t('cut', $lang) : t('copy', $lang));
  }

  async function pasteClip() {
    if (!clipboard) return;
    pushHistory();
    const { clip, cut } = clipboard;
    const res = await fetch(`/api/projects/${projectId}/clips`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        trackId: clip.trackId, mediaId: clip.mediaId, timelineStart: cut ? clip.timelineStart : currentSec,
        trimIn: clip.trimIn, trimOut: clip.trimOut
      })
    });
    if (res.ok) { clips = [...clips, await res.json()]; if (cut) clipboard = null; flash(t('paste', $lang)); }
  }

  async function deleteClip() {
    const c = selectedClip();
    if (!c) return;
    pushHistory();
    await fetch(`/api/clips/${c.id}`, { method: 'DELETE' });
    clips = clips.filter((x) => x.id !== c.id);
    selectedClipId = null;
  }

  async function splitAtPlayhead() {
    const c = selectedClip() || clips.find((c) => c.timelineStart <= currentSec && currentSec < c.timelineStart + (c.trimOut - c.trimIn));
    if (!c) return;
    pushHistory();
    const res = await fetch(`/api/clips/${c.id}`, {
      method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ splitAt: currentSec })
    });
    const d = await res.json();
    if (res.ok) { clips = clips.filter((x) => x.id !== c.id).concat(d.left, d.right); flash(t('split', $lang)); }
    else err = d.error || 'Error';
  }

  async function uploadThumb(e: Event) {
    // Capturar la referencia ANTES del await (e.currentTarget es null tras el await).
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const form = new FormData(); form.append('file', file);
    const res = await fetch(`/api/projects/${projectId}/thumbnail`, { method: 'POST', body: form });
    if (res.ok) { const d = await res.json(); project!.thumbnailUrl = d.thumbnailUrl; flash('Miniatura actualizada'); }
    input.value = '';
  }

  async function generateThumb() {
    const m = activeVideo?.media || media.find((x) => x.kind === 'video');
    if (!m) { err = 'Sube un video primero'; return; }
    const res = await fetch(`/api/projects/${projectId}/thumbnail`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mediaId: m.id, atSeconds: currentSec })
    });
    if (res.ok) { const d = await res.json(); project!.thumbnailUrl = d.thumbnailUrl; flash('Miniatura generada'); }
    else err = (await res.json().catch(() => ({}))).error || 'Error';
  }

  async function startExport() {
    const res = await fetch('/api/exports', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ projectId, preset })
    });
    if (res.ok) { exports = [await res.json(), ...exports]; pollExports(); flash('Exportación en cola'); }
    else err = (await res.json().catch(() => ({}))).error || 'Error';
  }

  let pollTimer: ReturnType<typeof setInterval> | null = null;
  function pollExports() {
    if (pollTimer) return;
    pollTimer = setInterval(async () => {
      const res = await fetch('/api/exports');
      if (!res.ok) return;
      exports = await res.json();
      if (!exports.some((e) => e.status === 'queued' || e.status === 'running')) {
        clearInterval(pollTimer!); pollTimer = null;
      }
    }, 1500);
  }

  let proxyTimer: ReturnType<typeof setInterval> | null = null;
  function pollProxies() {
    if (proxyTimer) return;
    proxyTimer = setInterval(async () => {
      const res = await fetch('/api/media');
      if (!res.ok) return;
      media = await res.json();
      if (!media.some((m) => m.proxyStatus === 'queued' || m.proxyStatus === 'running')) {
        clearInterval(proxyTimer!); proxyTimer = null;
      }
    }, 3000);
  }
  async function requestProxy(m: Media) {
    const res = await fetch(`/api/media/${m.id}/proxy`, { method: 'POST' });
    if (res.ok) {
      media = media.map((x) => x.id === m.id ? { ...x, proxyStatus: 'queued' } : x);
      pollProxies();
    }
  }

  function fmt(ms: number) { return formatTimestamp(ms).slice(0, 12); }
  function parseTime(s: string): number {
    const m = s.trim().match(/^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})$/);
    if (m) return ((+m[1] * 3600 + +m[2] * 60 + +m[3]) * 1000) + +m[4].padEnd(3, '0');
    return 0;
  }
</script>

<svelte:head><title>{project?.title || project?.name || 'Editor'} · {t('appName', $lang)}</title></svelte:head>
<svelte:window onkeydown={onKeydown} />

<div class="editor">
  <div class="top">
    <div>
      <h1>{project?.title || project?.name || '…'}</h1>
      <div class="row" style="margin-top:6px">
        <span class="muted">{duration.toFixed(1)}s · {project?.width}×{project?.height} · {project?.fps} fps</span>
        {#if msg}<span class="ok">{msg}</span>{/if}
        {#if err}<span class="error">{err}</span>{/if}
      </div>
    </div>
    <div class="row">
      <button class="btn secondary" onclick={() => (mediaModal = true)}>📁 {t('media', $lang)}</button>
      <button class="btn secondary" onclick={() => { saveSubtitles(); saveMetadata(); }}>{t('save', $lang)}</button>
      <button class="btn" onclick={() => (tab = 'export')}>{t('export', $lang)}</button>
    </div>
  </div>

  <div class="tabs">
    <button class={tab === 'editor' ? 'active' : ''} onclick={() => (tab = 'editor')}>{t('timeline', $lang)} & {t('subtitles', $lang)}</button>
    <button class={tab === 'metadata' ? 'active' : ''} onclick={() => (tab = 'metadata')}>{t('metadata', $lang)}</button>
    <button class={tab === 'export' ? 'active' : ''} onclick={() => (tab = 'export')}>{t('export', $lang)}</button>
    <button class={tab === 'ai' ? 'active' : ''} onclick={() => (tab = 'ai')}>{t('services', $lang)}</button>
  </div>

  {#if tab === 'editor'}
    <!-- Visor -->
    <div class="card preview">
        <div class="stage">
          <!-- Persistente: nunca se desmonta al cambiar de clip / playhead -->
          <video
            bind:this={videoEl}
            src={videoSrc}
            playsinline controls preload={activeVideo?.media.proxyUrl ? 'auto' : 'metadata'}
            style:display={activeVideo ? 'block' : 'none'}
            onloadedmetadata={() => (readySrc = videoSrc)}
            onemptied={() => (readySrc = '')}
            onplay={() => (playing = true)}
            onpause={() => { if (!videoEl?.ended) playing = false; }}
          ><track kind="captions" /></video>
          {#if !activeVideo}
            <div class="no-video">🎬</div>
          {/if}
          {#each activeImages as img (img.id)}
            <img class="overlay-img" src={img.previewUrl ? `/media/${img.previewUrl}` : img.url} alt={img.originalName} />
          {/each}
          {#if activeCue}
            <div class="subtitle-overlay">{activeCue.text}</div>
          {/if}
        </div>
        <!-- Audio multipista en preview (no se muestra en pantalla) -->
        <div class="sr-only" aria-hidden="true">
          {#each activeAudio as ac (ac.clip.id)}
            <audio bind:this={audioMap[ac.clip.id]} src={ac.media.playbackUrl || ac.media.url} preload="auto"></audio>
          {/each}
        </div>
        <div class="row controls">
          <button class="btn" onclick={togglePlay}>{playing ? '⏸ ' + t('pause', $lang) : '▶ ' + t('play', $lang)}</button>
          <input type="range" min="0" max={Math.max(duration, 1)} step="0.05" value={currentSec} oninput={(e) => seek(Number(e.currentTarget.value))} style="flex:1" />
          <span class="muted">{currentSec.toFixed(1)}s / {duration.toFixed(1)}s</span>
          {#if activeVideo?.media.proxyUrl}
            <span class="badge-source" title="Reproduciendo proxy ligero; la exportación usa el original">proxy</span>
          {/if}
        </div>
    </div>

    <!-- Línea de tiempo multipista -->
    <div style="margin-top:14px">
      <TrackTimeline
        bind:tracks bind:clips bind:selectedClipId {mediaMap} {duration} {currentSec} {t}
        onSplit={splitAtPlayhead} onDelete={deleteClip}
        onCopy={() => copyClip(false)} onCut={() => copyClip(true)} onPaste={pasteClip}
        onSeek={seek}
        onAddTrack={addTrack}
        onEditTrack={editTrack}
        collapsed={timelineCollapsed}
        onToggleCollapse={toggleTimeline}
        onEditStart={editStart}
        onEditCommit={editCommit}
        onEditCancel={editCancel}
      />
    </div>

    <!-- Subtítulos -->
    <div class="card" style="margin-top:14px">
      <div class="row" style="justify-content:space-between;margin-bottom:10px">
        <h2 style="margin:0;display:flex;align-items:center;gap:8px">
          <button class="collapse-btn" onclick={toggleSubtitles} title={subtitlesCollapsed ? 'Mostrar subtítulos' : 'Ocultar subtítulos'} aria-expanded={!subtitlesCollapsed}>{subtitlesCollapsed ? '▸' : '▾'}</button>
          📝 {t('subtitles', $lang)} ({subtitles.length})
          {#if saveStatus !== 'idle'}
            <span class="save-status {saveStatus}">{saveStatus === 'saving' ? 'Guardando…' : saveStatus === 'saved' ? '✓ Guardado' : 'Error al guardar'}</span>
          {/if}
        </h2>
        {#if !subtitlesCollapsed}
          <div class="row">
            <button class="btn secondary" onclick={() => srtFileInput?.click()}>{t('importSrt', $lang)}</button>
            <input type="file" accept=".srt" hidden bind:this={srtFileInput} onchange={onSrtFile} />
            <button class="btn secondary" onclick={downloadSrt}>{t('exportSrt', $lang)}</button>
            <button class="btn" onclick={saveSubtitles}>{t('save', $lang)}</button>
            {#if ttsEnabled}
              <button class="btn secondary" disabled={ttsBusy} onclick={openTtsModal} title="Genera un único audio con cada frase sonando en su tiempo (TTS)">{ttsBusy ? `Generando… ${ttsPct}%` : `🔊 ${t('genAudio', $lang)}`}</button>
            {/if}
          </div>
        {/if}
      </div>
      {#if !subtitlesCollapsed}
        <SubtitleTimeline bind:subtitles {duration} currentMs={currentMs} {t} onSeek={seek} />
        <div class="cue-editor">
          {#each subtitles as c, i (c.id ?? i)}
            <div class="cue-row{(currentMs >= c.startMs && currentMs <= c.endMs) ? ' active' : ''}" onclick={() => seek(c.startMs / 1000)} role="presentation">
              <span class="idx">{i + 1}</span>
              <input class="time" value={fmt(c.startMs)} onchange={(e) => { pushHistory(); c.startMs = Math.max(0, Math.min(c.endMs - 100, parseTime(e.currentTarget.value))); subtitles = [...subtitles]; }} />
              <span>→</span>
              <input class="time" value={fmt(c.endMs)} onchange={(e) => { pushHistory(); c.endMs = Math.max(c.startMs + 100, parseTime(e.currentTarget.value)); subtitles = [...subtitles]; }} />
              <textarea rows="1" bind:value={c.text} onfocus={pushHistory}></textarea>
              <button class="mini danger" onclick={() => { pushHistory(); subtitles = subtitles.filter((_, j) => j !== i); }}>✕</button>
            </div>
          {/each}
        </div>

        {#if ttsEnabled}
          {#if ttsError}<p class="error" style="margin:8px 0 0">{ttsError}</p>{/if}
          {#if ttsResult}
            <div class="tts-result">
              <div class="row" style="justify-content:space-between;align-items:center">
                <strong>🔊 Audio generado · {ttsResult.cueCount} frases · {(ttsResult.durationMs / 1000).toFixed(1)}s</strong>
                <button class="mini" onclick={() => (ttsResult = null)} title="Descartar">✕</button>
              </div>
              <audio controls src={ttsResult.dataUrl} style="width:100%"></audio>
              <p class="muted" style="font-size:12px;margin:4px 0">{ttsResult.filename} · {(ttsResult.size / 1024).toFixed(0)} KB</p>
              <div class="row" style="gap:8px">
                <button class="btn" onclick={downloadTts}>⬇ {t('download', $lang)}</button>
                <button class="btn" disabled={ttsAdding} onclick={addTtsToMedia}>{ttsAdding ? 'Agregando…' : t('addToMedia', $lang)}</button>
              </div>
              {#if ttsResult.adjustments.length}
                <div class="tts-adjust">
                  <p class="muted" style="font-size:12px;margin:8px 0 4px">⚠ {ttsResult.adjustments.length} subtítulo(s) se aceleraron para encajar en su tiempo. Revísalos y, si lo necesitas, edítalos aquí y vuelve a generar:</p>
                  <ul>
                    {#each ttsResult.adjustments as a (a.index)}
                      <li>#{a.index + 1} «{a.text}» — medía {(a.generatedMs / 1000).toFixed(1)}s y su hueco era {(a.windowMs / 1000).toFixed(1)}s → velocidad {a.speed}×</li>
                    {/each}
                  </ul>
                </div>
              {/if}
            </div>
          {/if}
        {/if}

        <details style="margin-top:10px">
          <summary class="muted">Pegar texto SRT</summary>
          <textarea rows="5" style="width:100%;margin-top:8px" bind:value={srtText} placeholder="1&#10;00:00:01,000 --> 00:00:03,000&#10;Texto…"></textarea>
          <button class="btn" onclick={() => importSrtText(srtText)}>{t('importSrt', $lang)}</button>
        </details>
      {/if}
    </div>
  {:else if tab === 'metadata'}
    <div class="grid meta-grid">
      <div class="card">
        <h2>{t('metadata', $lang)}</h2>
        {#if project}
          <label>{t('name', $lang)}<input bind:value={project.name} /></label>
          <label>{t('title', $lang)}<input bind:value={project.title} /></label>
          <label>{t('description', $lang)}<textarea rows="8" bind:value={project.description}></textarea></label>
          <label>{t('tags', $lang)}<input value={Array.isArray(project.tags) ? project.tags.join(', ') : project.tags} oninput={(e) => (project!.tags = e.currentTarget.value)} /></label>
          <button class="btn" onclick={saveMetadata}>{t('save', $lang)}</button>
        {/if}
      </div>
      <div class="card">
        <h2>{t('thumbnail', $lang)}</h2>
        {#if project?.thumbnailUrl}
          <img class="thumb-preview" src={project.thumbnailUrl} alt="Miniatura" />
        {:else}<div class="thumb-empty">Sin miniatura</div>{/if}
        <div class="row" style="margin-top:10px">
          <button class="btn secondary" onclick={() => thumbFileInput?.click()}>{t('uploadThumbnail', $lang)}</button>
          <input type="file" accept="image/*" hidden bind:this={thumbFileInput} onchange={uploadThumb} />
          <button class="btn secondary" onclick={generateThumb}>{t('generateThumbnail', $lang)}</button>
        </div>
      </div>
    </div>
  {:else if tab === 'export'}
    <div class="grid meta-grid">
      <div class="card">
        <h2>{t('presets', $lang)}</h2>
        <div class="presets">
          {#each presets as p (p.id)}
            <label class={preset === p.id ? 'preset chosen' : 'preset'}>
              <input type="radio" name="preset" value={p.id} bind:group={preset} />
              <div><strong>{p.label}</strong><div class="muted">{p.description}</div></div>
            </label>
          {/each}
        </div>
        <button class="btn" style="margin-top:12px" onclick={startExport}>▶ {t('export', $lang)}</button>
        <p class="muted" style="margin-top:8px">MP4 H.264 + AAC (yuv420p, faststart) compatible con YouTube. Cola de 1 trabajo para cuidar RAM/CPU.</p>
      </div>
      <div class="card">
        <h2>{t('export', $lang)}</h2>
        {#each exports as e (e.id)}
          <div class="export-item">
            <div class="row" style="justify-content:space-between">
              <strong>{e.preset}</strong>
              <span class="status {e.status}">{t(e.status as 'queued', $lang)} {e.status === 'running' ? e.progress + '%' : ''}</span>
            </div>
            {#if e.status === 'running'}<progress value={e.progress} max="100" style="width:100%"></progress>{/if}
            {#if e.error}<p class="error">{e.error}</p>{/if}
            {#if e.status === 'done' && e.downloadUrl}
              <a class="btn" href={e.downloadUrl} download>⬇ {t('download', $lang)}</a>
            {/if}
          </div>
        {:else}<p class="muted">Sin exportaciones todavía.</p>{/each}
      </div>
    </div>
  {:else}
    <AIServices {media} onMediaAdded={() => load()} onImportSrt={(srt) => importSrtText(srt)} />
  {/if}
</div>

<!-- Modal de edición de pista -->
{#if editingTrack}
  <div class="modal-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) editingTrack = null; }} onkeydown={(e) => { if (e.key === 'Escape') editingTrack = null; }} tabindex="-1">
    <div class="modal" role="dialog" aria-modal="true" aria-label="Editar pista" tabindex="-1">
      <h3 style="margin:0">Editar pista · {editingTrack.name}</h3>
      <label>Nombre<input bind:value={trackForm.name} /></label>
      <label>Tipo
        <select bind:value={trackForm.kind}>
          <option value="video">Video</option>
          <option value="audio">Audio</option>
          <option value="image">Imagen</option>
          <option value="subtitle">Subtítulos</option>
        </select>
      </label>
      {#if trackForm.kind !== 'subtitle'}
        <label class="check"><input type="checkbox" bind:checked={trackForm.muted} /> Silenciar pista</label>
      {/if}
      {#if trackForm.kind === 'video' || trackForm.kind === 'image'}
        <label class="check"><input type="checkbox" bind:checked={trackForm.hidden} /> Ocultar pista</label>
      {/if}
      <div class="row" style="gap:8px;margin-top:6px">
        <button class="btn" onclick={saveEditingTrack}>{t('save', $lang)}</button>
        <button class="btn secondary" onclick={() => (editingTrack = null)}>Cancelar</button>
        <button class="btn secondary" style="margin-left:auto;color:#fca5a5" onclick={removeEditingTrack}>{t('delete', $lang)}</button>
      </div>
    </div>
  </div>
{/if}

<!-- Modal de parámetros de generación de audio (TTS desde subtítulos) -->
{#if ttsModal}
  <div class="modal-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) ttsModal = false; }} onkeydown={(e) => { if (e.key === 'Escape') ttsModal = false; }} tabindex="-1">
    <div class="modal" role="dialog" aria-modal="true" aria-label="Generar audio desde subtítulos" tabindex="-1">
      <h3 style="margin:0">🔊 Generar audio desde subtítulos</h3>
      <p class="muted" style="font-size:12px;margin:0">Se genera un único audio con cada frase sonando en su tiempo. Si una frase no cabe en su hueco, se acelerará para encajar y se listará para revisión.</p>
      <label>Voz
        <select bind:value={ttsVoice}>
          <option value="">Predeterminada</option>
          <option value="M1">M1</option><option value="M2">M2</option><option value="M3">M3</option><option value="M4">M4</option><option value="M5">M5</option>
          <option value="F1">F1</option><option value="F2">F2</option><option value="F3">F3</option><option value="F4">F4</option><option value="F5">F5</option>
        </select>
      </label>
      <label>Idioma
        <select bind:value={ttsLang}>
          <option value="">Predeterminado</option>
          <option value="es">Español</option>
          <option value="en">English</option>
          <option value="fr">Français</option>
          <option value="pt">Português</option>
        </select>
      </label>
      <label>Velocidad (1 = normal)
        <input type="number" min="0.7" max="2" step="0.05" placeholder="auto" bind:value={ttsSpeed} />
      </label>
      <div class="row" style="gap:8px;margin-top:6px">
        <button class="btn" onclick={confirmTtsGeneration}>Aceptar</button>
        <button class="btn secondary" onclick={() => (ttsModal = false)}>Cancelar</button>
      </div>
    </div>
  </div>
{/if}

<!-- Modal de biblioteca de medios -->
{#if mediaModal}
  <div class="modal-backdrop" role="presentation" onclick={(e) => { if (e.target === e.currentTarget) mediaModal = false; }} onkeydown={(e) => { if (e.key === 'Escape') mediaModal = false; }} tabindex="-1">
    <div class="modal media-modal" role="dialog" aria-modal="true" aria-label="Medios" tabindex="-1">
      <div class="row" style="justify-content:space-between;align-items:center">
        <h2 style="margin:0">📁 {t('media', $lang)}</h2>
        <button class="btn secondary" onclick={() => (mediaModal = false)} title="Cerrar">✕</button>
      </div>
      <p class="muted" style="font-size:12px;margin:0">Los archivos <b>SRT</b> se importan como subtítulos del proyecto (sección Subtítulos), no como clips de la pista SRT. El resto se añade a una pista con ＋.</p>
      <div class="row">
        <button class="btn secondary" disabled={upload?.active} onclick={() => mediaFileInput?.click()}>＋ {t('uploadMedia', $lang)}</button>
        <input type="file" multiple hidden bind:this={mediaFileInput} onchange={uploadMedia} accept="video/*,audio/*,image/*,.srt,.vtt" />
        <span class="muted" style="font-size:12px">Puedes seleccionar varios archivos a la vez.</span>
      </div>
      {#if upload?.active}
        <div class="upload-progress">
          <progress value={upload.loaded} max={upload.total || 1}></progress>
          <span class="muted" style="font-size:12px;white-space:nowrap">{upload.count} archivo(s) · {upload.total ? Math.round((upload.loaded / upload.total) * 100) : 0}%</span>
        </div>
      {/if}
      {#if uploadMsg}
        <p class={uploadMsg.kind === 'warn' ? 'warn' : 'muted'} style="font-size:12px;margin:0">{uploadMsg.text}</p>
      {/if}
      {#if err}
        <p class="error" style="font-size:12px;margin:0">{err}</p>
      {/if}
      <div class="media-list">
        {#each media as m (m.id)}
          <div class="media-item">
            <span class="kind {m.kind}">{m.kind[0].toUpperCase()}</span>
            <span class="name" title={m.originalName}>{m.originalName}</span>
            <span class="muted">{m.duration ? m.duration.toFixed(1) + 's' : ''}</span>
            {#if m.kind === 'video'}
              {#if m.proxyStatus === 'ready'}
                <span class="proxy-tag ready" title="Proxy ligero listo para el visor">⚡proxy</span>
              {:else if m.proxyStatus === 'running' || m.proxyStatus === 'queued'}
                <span class="proxy-tag" title="Generando proxy en segundo plano">⏳</span>
              {:else if m.proxyStatus === 'error'}
                <button class="mini" onclick={() => requestProxy(m)} title="Reintentar proxy">↻</button>
              {:else}
                <button class="mini" onclick={() => requestProxy(m)} title="Generar proxy ligero para vista previa">⚡</button>
              {/if}
            {/if}
            {#if m.kind === 'subtitle'}
              <button class="mini" onclick={() => addToTrack(m)} title="Importar este SRT como subtítulos del proyecto">⇩</button>
            {:else}
              <button class="mini" onclick={(e) => togglePicker(m, e)} title="Elegir pista destino">＋</button>
            {/if}
          </div>
        {/each}
      </div>
    </div>
  </div>
  {#if mediaPicker}
    <div class="media-track-picker" style={mediaPicker.style}>
      <div class="muted" style="font-size:11px;margin-bottom:4px">Añadir a pista:</div>
      {#each tracks as tr (tr.id)}
        <button class="mini" onclick={() => { addToTrack(mediaPicker!.m, tr.id); mediaPicker = null; }}>{tr.name} ({tr.kind})</button>
      {/each}
      <button class="mini" onclick={() => (mediaPicker = null)}>Cancelar</button>
    </div>
  {/if}
{/if}

<style>
  .editor { display: flex; flex-direction: column; gap: 14px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .top h1 { margin: 0; }
  .ok { color: #86efac; font-size: 12px; }
  .tabs { display: flex; gap: 6px; border-bottom: 1px solid #273043; padding-bottom: 8px; }
  .tabs button { background: transparent; color: #94a3b8; border: 0; padding: 7px 12px; cursor: pointer; border-radius: 5px; font-size: 13px; }
  .tabs button.active { background: #1e293b; color: #fff; }
  .preview { padding: 12px; }
  .collapse-btn { background: transparent; color: #94a3b8; border: 1px solid #273043; border-radius: 5px; padding: 2px 8px; cursor: pointer; font-size: 13px; line-height: 1.4; }
  .collapse-btn:hover { background: #1e293b; color: #fff; }
  .stage { position: relative; aspect-ratio: 16/9; background: #000; border-radius: 6px; overflow: hidden; cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .stage video { width: 100%; height: 100%; object-fit: contain; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .badge-source, .proxy-tag { font-size: 10px; padding: 2px 6px; border-radius: 99px; background: #1e3a8a; color: #bfdbfe; white-space: nowrap; }
  .proxy-tag.ready { background: #065f46; color: #d1fae5; }
  .no-video { font-size: 54px; color: #334155; }
  .overlay-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
  .subtitle-overlay { position: absolute; bottom: 7%; left: 5%; right: 5%; text-align: center; color: #fff; font-size: clamp(14px, 2.2vw, 28px); font-weight: 700; text-shadow: 0 2px 4px #000, 0 0 8px #000; white-space: pre-wrap; pointer-events: none; }
  .controls { margin-top: 10px; }
  .media-list { overflow-y: auto; flex: 1; display: flex; flex-direction: column; gap: 5px; margin-top: 8px; }
  .media-item { display: flex; align-items: center; gap: 7px; background: #10151f; border: 1px solid #273043; border-radius: 5px; padding: 5px 7px; font-size: 12px; }
  .media-item .name { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .media-track-picker { position: fixed; z-index: 200; background: #0f131b; border: 1px solid #2a3244; border-radius: 6px; padding: 8px; display: flex; flex-direction: column; gap: 4px; min-width: 180px; max-height: 60vh; overflow-y: auto; box-shadow: 0 8px 24px #000a; }
  .media-item { position: relative; }
  .modal-backdrop { position: fixed; inset: 0; background: #000a; display: flex; align-items: center; justify-content: center; z-index: 100; }
  .modal { background: #121620; border: 1px solid #2a3244; border-radius: 10px; padding: 18px; width: min(420px, 92vw); display: flex; flex-direction: column; gap: 12px; }
  .media-modal { width: min(640px, 94vw); max-height: 84vh; }
  .media-modal .media-list { max-height: 56vh; }
  .upload-progress { display: flex; align-items: center; gap: 10px; }
  .upload-progress progress { flex: 1; height: 10px; }
  .warn { color: #fbbf24; }
  .save-status { font-size: 11px; font-weight: 600; }
  .save-status.saving { color: #93c5fd; }
  .save-status.saved { color: #86efac; }
  .save-status.error { color: #fca5a5; }
  .tts-result { margin-top: 12px; border: 1px solid #2a3244; border-radius: 8px; padding: 12px; background: #10151f; display: flex; flex-direction: column; gap: 8px; }
  .tts-result audio { border-radius: 6px; }
  .tts-adjust { border-top: 1px solid #2a3244; margin-top: 4px; padding-top: 4px; }
  .tts-adjust ul { margin: 0; padding-left: 20px; font-size: 12px; color: #cbd5e1; display: grid; gap: 3px; }
  .modal label { display: grid; gap: 5px; font-size: 13px; }
  .modal label.check { display: flex; align-items: center; gap: 8px; }
  .kind { display: inline-flex; width: 20px; height: 20px; align-items: center; justify-content: center; border-radius: 3px; font-size: 10px; font-weight: 700; background: #334155; }
  .kind.video { background: #2563eb; }
  .kind.audio { background: #059669; }
  .kind.image { background: #d97706; }
  .kind.subtitle { background: #7c3aed; }
  .mini { background: #273247; color: #e5e7eb; border: 1px solid #3b4760; border-radius: 4px; padding: 2px 6px; cursor: pointer; font-size: 12px; }
  .mini.danger:hover { background: #7f1d1d; }
  .cue-editor { margin-top: 12px; display: flex; flex-direction: column; gap: 6px; max-height: 260px; overflow-y: auto; }
  .cue-row { display: flex; gap: 6px; align-items: center; font-size: 12px; border-radius: 4px; padding: 2px 4px; cursor: pointer; }
  .cue-row.active { background: #064e3b; outline: 1px solid #10b981; }
  .cue-row .idx { width: 24px; color: #8b95ad; text-align: right; }
  .cue-row .time { width: 108px; font-family: monospace; font-size: 11px; padding: 4px 5px; }
  .cue-row textarea { flex: 1; resize: none; padding: 4px 7px; }
  .meta-grid { grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr); }
  .card label { display: grid; gap: 5px; margin-bottom: 12px; }
  .thumb-preview, .thumb-empty { width: 100%; aspect-ratio: 16/9; object-fit: cover; background: #0b0e14; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #475569; }
  .presets { display: flex; flex-direction: column; gap: 6px; max-height: 380px; overflow-y: auto; }
  .preset { display: flex; gap: 10px; align-items: flex-start; background: #10151f; border: 1px solid #273043; padding: 9px; border-radius: 6px; cursor: pointer; }
  .preset.chosen { border-color: #3b82f6; background: #17233a; }
  .export-item { border-bottom: 1px solid #273043; padding: 10px 0; }
  .status { font-size: 11px; padding: 3px 7px; border-radius: 99px; background: #334155; }
  .status.done { background: #065f46; color: #d1fae5; }
  .status.error { background: #7f1d1d; color: #fee2e2; }
  .status.running { background: #1e40af; color: #dbeafe; }
  @media (max-width: 1000px) { .meta-grid { grid-template-columns: 1fr; } }
</style>

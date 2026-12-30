<script lang="ts">
  import { onMount } from 'svelte';
  import { lang, t } from '$lib/i18n';

  interface Svc { key: 'whisper' | 'tts' | 'musicgen'; name: string; description: string; url: string; enabled: boolean; source: string; options: Record<string, unknown> }
  type AudioResult = { kind: 'audio'; dataUrl: string; filename: string; mimeType: string; size: number };
  type WhisperResult = { kind: 'whisper'; srt: string; cues: { startMs: number; endMs: number; text: string }[]; language: string };
  type GenResult = AudioResult | WhisperResult;
  let {
    media = [],
    onMediaAdded = () => {},
    onImportSrt = (_s: string) => {}
  }: {
    media: { id: string; originalName: string; kind: string }[];
    onMediaAdded?: () => void;
    onImportSrt?: (srt: string) => void;
  } = $props();

  let services = $state<Svc[]>([]);
  let error = $state('');
  let msg = $state('');
  let busy = $state('');
  let elapsed = $state(0);
  let progressTimer: ReturnType<typeof setInterval> | null = null;
  let adding = $state(false);
  let result = $state<GenResult | null>(null);
  let whisperMedia = $state('');
  let whisperLang = $state('');
  let ttsText = $state('');
  let ttsVoice = $state('');
  let ttsSpeed = $state<number | ''>('');
  let musicPrompt = $state('');
  let musicSeconds = $state<number | ''>('');
  let musicModel = $state('');

  async function load() {
    const res = await fetch('/api/services');
    if (res.ok) {
      services = Object.values(await res.json());
      const w = get('whisper')?.options || {};
      const tts = get('tts')?.options || {};
      const mg = get('musicgen')?.options || {};
      whisperLang = String(w.language || '');
      ttsVoice = String(tts.voice || '');
      ttsSpeed = tts.speed ? Number(tts.speed) : '';
      musicSeconds = mg.seconds ? Number(mg.seconds) : '';
      musicModel = String(mg.model || '');
    }
  }
  onMount(load);

  async function call(key: string, body: Record<string, unknown>) {
    error = '';
    msg = '';
    result = null;
    busy = key;
    elapsed = 0;
    progressTimer = setInterval(() => elapsed++, 1000); // segundos transcurridos (el servicio no da % real)
    try {
      const res = await fetch(`/api/services/${key}/generate`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
      });
      let j: Record<string, unknown> = {};
      try { j = await res.json(); } catch { j = {}; }
      if (!res.ok) { error = (j.error as string) || `Error ${res.status}`; return; }
      if (key === 'whisper') {
        result = {
          kind: 'whisper',
          srt: String(j.srt || ''),
          cues: (j.cues as WhisperResult['cues']) || [],
          language: String(j.language || '')
        };
      } else {
        result = {
          kind: 'audio',
          dataUrl: String(j.dataUrl || ''),
          filename: String(j.filename || 'audio.wav'),
          mimeType: String(j.mimeType || 'audio/wav'),
          size: Number(j.size || 0)
        };
      }
    } catch (e) {
      error = `No se pudo contactar con el servicio: ${e instanceof Error ? e.message : String(e)}`;
    } finally {
      busy = '';
      if (progressTimer) { clearInterval(progressTimer); progressTimer = null; }
    }
  }

  function dataUrlToBlob(dataUrl: string): Promise<Blob> {
    return fetch(dataUrl).then((r) => r.blob());
  }

  function downloadBlob(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  }

  async function downloadResult() {
    if (!result) return;
    error = '';
    try {
      if (result.kind === 'audio') downloadBlob(await dataUrlToBlob(result.dataUrl), result.filename);
      else downloadBlob(new Blob([result.srt], { type: 'application/x-subrip;charset=utf-8' }), 'subtitulos.srt');
    } catch { error = 'No se pudo descargar el resultado'; }
  }

  async function addResultToMedia() {
    if (!result || result.kind !== 'audio') return;
    adding = true; error = ''; msg = '';
    try {
      const blob = await dataUrlToBlob(result.dataUrl);
      const form = new FormData();
      form.append('files', blob, result.filename);
      const res = await fetch('/api/media', { method: 'POST', body: form });
      if (res.ok) { msg = 'Audio agregado a medios'; onMediaAdded(); }
      else error = (await res.json().catch(() => ({}))).error || 'Error al agregar a medios';
    } catch { error = 'Error al agregar a medios'; }
    finally { adding = false; }
  }

  function addResultToSubtitles() {
    if (!result || result.kind !== 'whisper') return;
    msg = '';
    onImportSrt(result.srt);
  }

  // Validación con mensaje claro: el botón ya no se queda "muerto" en silencio cuando
  // falta el campo obligatorio (antes estaba disabled y al pulsar no pasaba nada).
  function submitWhisper() {
    if (!whisperMedia) { error = 'Selecciona primero un medio de video o audio para transcribir'; return; }
    call('whisper', { mediaId: whisperMedia, ...(whisperLang ? { language: whisperLang } : {}) });
  }
  function submitTts() {
    if (!ttsText.trim()) { error = 'Escribe el texto que se va a locutar'; return; }
    call('tts', { text: ttsText, ...(ttsVoice ? { voice: ttsVoice } : {}), ...(ttsSpeed ? { speed: Number(ttsSpeed) } : {}) });
  }
  function submitMusic() {
    if (!musicPrompt.trim()) { error = 'Escribe un prompt para generar la música (en inglés da mejores resultados)'; return; }
    call('musicgen', { prompt: musicPrompt, ...(musicSeconds ? { seconds: Number(musicSeconds) } : {}), ...(musicModel ? { model: musicModel } : {}) });
  }

  function get(key: string) { return services.find((s) => s.key === key); }
</script>

<div class="card">
  <h2>🤖 {t('services', $lang)}</h2>
  <p class="muted">Configura las URLs en Ajustes para activar estos servicios bajo demanda. Si están desactivados, tampoco aparecen como herramientas MCP.</p>
  {#if error}<p class="error">{error}</p>{/if}
  {#if msg}<p class="ok">{msg}</p>{/if}
  {#if busy}
    <div class="progress-wrap">
      <progress style="flex:1"></progress>
      <span class="muted" style="font-size:12px;white-space:nowrap">Procesando… {elapsed}s</span>
    </div>
  {/if}
  <div class="grid svcs">
    <div class={get('whisper')?.enabled ? 'svc' : 'svc off'}>
      <h3>{t('whisper', $lang)}</h3>
      <p class="muted">{get('whisper')?.description}</p>
      {#if get('whisper')?.enabled}
        <select bind:value={whisperMedia}>
          <option value="">— medio —</option>
          {#each media.filter((m) => m.kind === 'video' || m.kind === 'audio') as m}<option value={m.id}>{m.originalName}</option>{/each}
        </select>
        <select bind:value={whisperLang} title="Idioma (auto si vacío)">
          <option value="">Idioma: auto</option><option value="es">Español</option><option value="en">English</option><option value="fr">Français</option><option value="pt">Português</option>
        </select>
        <button class="btn" disabled={busy === 'whisper'} onclick={submitWhisper}>{busy === 'whisper' ? 'Transcribiendo…' : t('generate', $lang)}</button>
      {:else}<span class="pill">{t('disabled', $lang)}</span>{/if}
    </div>
    <div class={get('tts')?.enabled ? 'svc' : 'svc off'}>
      <h3>{t('tts', $lang)}</h3>
      <p class="muted">{get('tts')?.description}</p>
      {#if get('tts')?.enabled}
        <textarea rows="2" placeholder="Texto a locutar…" bind:value={ttsText}></textarea>
        <div class="row">
          <select bind:value={ttsVoice} title="Voz">
            <option value="">Voz: M1</option>
            <option value="M1">M1</option><option value="M2">M2</option><option value="M3">M3</option><option value="M4">M4</option><option value="M5">M5</option>
            <option value="F1">F1</option><option value="F2">F2</option><option value="F3">F3</option><option value="F4">F4</option><option value="F5">F5</option>
          </select>
          <input type="number" min="0.7" max="2" step="0.05" placeholder="Velocidad" bind:value={ttsSpeed} style="width:100px" />
        </div>
        <button class="btn" disabled={busy === 'tts'} onclick={submitTts}>{busy === 'tts' ? 'Generando…' : t('generate', $lang)}</button>
      {:else}<span class="pill">{t('disabled', $lang)}</span>{/if}
    </div>
    <div class={get('musicgen')?.enabled ? 'svc' : 'svc off'}>
      <h3>{t('musicgen', $lang)}</h3>
      <p class="muted">{get('musicgen')?.description}</p>
      {#if get('musicgen')?.enabled}
        <textarea rows="2" placeholder="Prompt en inglés: warm acoustic guitar, lo-fi beat…" bind:value={musicPrompt}></textarea>
        <div class="row">
          <select bind:value={musicModel}>
            <option value="">sm-music</option><option value="sm-music">sm-music</option><option value="sm-sfx">sm-sfx</option><option value="medium">medium</option>
          </select>
          <input type="number" min="1" max="120" placeholder="Segundos" bind:value={musicSeconds} style="width:100px" />
        </div>
        <button class="btn" disabled={busy === 'musicgen'} onclick={submitMusic}>{busy === 'musicgen' ? 'Generando…' : t('generate', $lang)}</button>
      {:else}<span class="pill">{t('disabled', $lang)}</span>{/if}
    </div>
  </div>

  {#if result}
    <div class="gen-result">
      <div class="row" style="justify-content:space-between;align-items:center">
        <strong>{result.kind === 'audio' ? '🎵 Resultado generado' : '📝 Transcripción lista'}</strong>
        <button class="mini" onclick={() => (result = null)} title="Descartar">✕</button>
      </div>
      {#if result.kind === 'audio'}
        <audio controls src={result.dataUrl} style="width:100%"></audio>
        <p class="muted" style="font-size:12px;margin:4px 0">{result.filename} · {(result.size / 1024).toFixed(0)} KB</p>
        <div class="row" style="gap:8px">
          <button class="btn" onclick={downloadResult}>⬇ {t('download', $lang)}</button>
          <button class="btn" disabled={adding} onclick={addResultToMedia}>{adding ? 'Agregando…' : '＋ Agregar a medios'}</button>
        </div>
      {:else}
        <p class="muted" style="font-size:12px;margin:4px 0">{result.cues.length} segmentos · idioma: {result.language || 'auto'}</p>
        <div class="row" style="gap:8px">
          <button class="btn" onclick={downloadResult}>⬇ Descargar SRT</button>
          <button class="btn" onclick={addResultToSubtitles}>＋ Agregar a subtítulos</button>
        </div>
      {/if}
    </div>
  {/if}
</div>

<style>
  .svcs { grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); }
  .svc { background: #10151f; border: 1px solid #273043; border-radius: 8px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
  .svc.off { opacity: 0.55; }
  .svc h3 { font-size: 14px; margin: 0; }
  .pill { display: inline-block; width: fit-content; font-size: 11px; padding: 3px 8px; background: #374151; border-radius: 99px; }
  .ok { color: #86efac; font-size: 12px; }
  .progress-wrap { display: flex; align-items: center; gap: 10px; margin: 10px 0; }
  .progress-wrap progress { height: 10px; }
  .gen-result { margin-top: 14px; border: 1px solid #2a3244; border-radius: 8px; padding: 12px; background: #10151f; display: flex; flex-direction: column; gap: 8px; }
  .gen-result audio { border-radius: 6px; }
</style>

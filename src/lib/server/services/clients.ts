import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getModels } from '../db';
import { config } from '../config';
import { extractLightAudio, probeMedia, runProcess } from '../ffmpeg';
import { serializeMedia } from '../serialize';
import { getServices, type ServiceInfo, type ServiceKey } from './index';
import type { SubtitleCue } from '$lib/srt';
import { toSrt } from '$lib/srt';

function headersFor(svc: ServiceInfo): Record<string, string> {
  const h: Record<string, string> = {};
  const apiKey = String(svc.options.apiKey || '');
  const token = String(svc.options.token || '');
  if (svc.key === 'whisper' && apiKey) h['X-API-Key'] = apiKey;
  if (svc.key === 'musicgen' && (token || apiKey)) h['Authorization'] = `Bearer ${token || apiKey}`;
  return h;
}

function endpoint(svc: ServiceInfo, subPath: string): string {
  const p = subPath.startsWith('/') ? subPath : '/' + subPath;
  return `${svc.url}${p}`;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = 600_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function saveAudioBuffer(buf: Buffer, mimeType: string, originalName: string, ownerId: string) {
  const ext = mimeType.includes('mpeg') || originalName.endsWith('.mp3') ? 'mp3'
    : mimeType.includes('ogg') ? 'ogg'
    : mimeType.includes('flac') ? 'flac'
    : 'wav';
  const filename = `${crypto.randomUUID()}.${ext}`;
  const storagePath = path.join(config.uploadsDir, filename);
  fs.writeFileSync(storagePath, buf);
  let duration = 0;
  try {
    const probe = await probeMedia(storagePath);
    duration = Number((probe.format as Record<string, unknown>)?.duration || 0);
  } catch { /* duración opcional */ }
  const { Media } = getModels();
  const row = await Media.create({
    ownerId, filename, originalName, kind: 'audio', mimeType: mimeType || `audio/${ext}`,
    size: buf.length, storagePath, duration, width: null, height: null, probe: null
  });
  return serializeMedia(row);
}

function servicePath(options: Record<string, unknown>, key: string, fallback: string): string {
  const p = options[key];
  return typeof p === 'string' && p.trim() ? p.trim() : fallback;
}

/** whisper-local (v1.1.0): POST /v1/audio/transcriptions con response_format=verbose_json → segmentos → SRT. */
export async function transcribeWithWhisper(ownerId: string, mediaId: string, opts?: { language?: string; outputSrt?: boolean }) {
  const services = await getServices();
  const svc = services.whisper;
  if (!svc.enabled) throw new Error('El servicio Whisper está desactivado');
  const { Media } = getModels();
  const m = await Media.findOne({ where: { id: mediaId, ownerId } });
  if (!m) throw new Error('Medio no encontrado');
  if (!fs.existsSync(m.storagePath)) throw new Error('El archivo de medios no existe en disco');

  // whisper-local limita a MAX_UPLOAD_MB=100; reducimos a mono 16kHz si hace falta
  let sendPath = m.storagePath;
  let sendName = m.originalName;
  let tempPath: string | null = null;
  if (Number(m.size) > 90 * 1024 * 1024) {
    tempPath = path.join(config.tmpDir, `${crypto.randomUUID()}.mp3`);
    await extractLightAudio(m.storagePath, tempPath);
    sendPath = tempPath;
    sendName = `${path.basename(m.originalName, path.extname(m.originalName))}.mp3`;
  }

  try {
    const form = new FormData();
    form.append('file', new Blob([fs.readFileSync(sendPath)]), sendName);
    form.append('response_format', 'verbose_json');
    if (opts?.language) form.append('language', opts.language);
    else if (svc.options.language) form.append('language', String(svc.options.language));
    const model = String(svc.options.model || 'base');
    if (model) form.append('model', model);

    const res = await fetchWithTimeout(endpoint(svc, servicePath(svc.options, 'path', '/v1/audio/transcriptions')), {
      method: 'POST', headers: headersFor(svc), body: form
    }, 900_000);
    if (!res.ok) throw new Error(`Whisper respondió ${res.status}: ${(await res.text()).slice(0, 500)}`);

    const json = await res.json().catch(() => null);
    let cues: SubtitleCue[] = [];
    let text = '';
    let language = opts?.language || (json?.language as string) || '';
    if (json && Array.isArray(json.segments) && json.segments.length) {
      cues = json.segments
        .map((s: { start?: number; end?: number; text?: string }) => ({
          startMs: Math.round(Number(s.start || 0) * 1000),
          endMs: Math.round(Number(s.end || 0) * 1000),
          text: String(s.text || '').trim()
        }))
        .filter((c: SubtitleCue) => c.text && c.endMs > c.startMs);
      text = String(json.text || cues.map((c) => c.text).join(' '));
    } else {
      text = String(json?.text || '');
      if (text) cues = [{ startMs: 0, endMs: Math.max(3000, Math.round(Number(json?.duration || 5) * 1000)), text }];
    }
    return { text, srt: toSrt(cues), cues, language, media: m.originalName };
  } finally {
    if (tempPath && fs.existsSync(tempPath)) fs.unlinkSync(tempPath);
  }
}

/** Núcleo TTS (supertonic-tts v1.3.1, POST /v1/tts): devuelve el buffer de audio SIN guardar. */
async function synthesizeTts(body: { text: string; voice?: string; language?: string; speed?: number }) {
  const services = await getServices();
  const svc = services.tts;
  if (!svc.enabled) throw new Error('El servicio TTS está desactivado');
  const payload: Record<string, unknown> = {
    text: body.text,
    voice: body.voice || svc.options.voice || 'M1',
    lang: body.language || svc.options.lang || 'es',
    response_format: 'wav'
  };
  if (body.speed ?? svc.options.speed) payload.speed = Number(body.speed ?? svc.options.speed);
  const res = await fetchWithTimeout(endpoint(svc, servicePath(svc.options, 'path', '/v1/tts')), {
    method: 'POST', headers: { 'content-type': 'application/json', ...headersFor(svc) },
    body: JSON.stringify(payload)
  }, 600_000);
  if (!res.ok) throw new Error(`TTS respondió ${res.status}: ${(await res.text()).slice(0, 500)}`);
  return { buf: Buffer.from(await res.arrayBuffer()), mimeType: res.headers.get('content-type') || 'audio/wav' };
}

/** Convierte un buffer de audio en un "resultado embebido" (data URL) para la UI web,
 *  que ofrece Descargar y/o Agregar a medios por separado (no se autoguarda). */
function audioEmbed(buf: Buffer, mimeType: string, filename: string) {
  return { dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`, filename, mimeType, size: buf.length, kind: 'audio' };
}

/** TTS embebido (web): genera y devuelve data URL, sin crear medio. */
export async function generateTtsEmbed(body: { text: string; voice?: string; language?: string; speed?: number }) {
  const { buf, mimeType } = await synthesizeTts(body);
  return audioEmbed(buf, mimeType, 'tts.wav');
}

/** supertonic-tts: genera y guarda como medio (lo usan las herramientas MCP). */
export async function generateTts(ownerId: string, body: { text: string; voice?: string; language?: string; speed?: number }) {
  const { buf, mimeType } = await synthesizeTts(body);
  return saveAudioBuffer(buf, mimeType, 'tts.wav', ownerId);
}

/** Núcleo stable-audio-3-cpu: POST /v1/jobs → polling → GET /v1/jobs/{id}/audio. Devuelve buffer SIN guardar. */
async function synthesizeMusic(body: { prompt: string; duration?: number; seconds?: number; model?: string; seed?: number }) {
  const services = await getServices();
  const svc = services.musicgen;
  if (!svc.enabled) throw new Error('El servicio de música está desactivado');
  const headers = { 'content-type': 'application/json', ...headersFor(svc) };
  const seconds = Math.max(1, Math.min(120, Math.round(Number(body.seconds ?? body.duration ?? 30))));
  const payload: Record<string, unknown> = {
    prompt: body.prompt,
    seconds,
    model: body.model || svc.options.model || 'sm-music',
    decoder: svc.options.decoder || 'same-s'
  };
  if (body.seed ?? svc.options.seed) payload.seed = Number(body.seed ?? svc.options.seed);
  if (svc.options.steps) payload.steps = Number(svc.options.steps);
  if (svc.options.cfg) payload.cfg = Number(svc.options.cfg);
  if (svc.options.negative_prompt) payload.negative_prompt = String(svc.options.negative_prompt);
  if (svc.options.threads) payload.threads = Number(svc.options.threads);

  const base = svc.url;
  const jobsRes = await fetchWithTimeout(`${base}/v1/jobs`, { method: 'POST', headers, body: JSON.stringify(payload) }, 60_000);

  let wav: Response;
  if (jobsRes.ok || jobsRes.status === 202) {
    const job = await jobsRes.json();
    const id = job.id as string;
    const deadline = Date.now() + 900_000;
    let status = job.status as string;
    while (status === 'queued' || status === 'running') {
      if (Date.now() > deadline) throw new Error('Tiempo de espera agotado generando música');
      await new Promise((r) => setTimeout(r, 3000));
      const poll = await fetchWithTimeout(`${base}/v1/jobs/${encodeURIComponent(id)}`, { headers: headersFor(svc) }, 30_000);
      if (!poll.ok) throw new Error(`Error consultando trabajo: ${poll.status}`);
      const j = await poll.json();
      status = j.status as string;
      if (status === 'error') {
        const err = j.error as { message?: string } | string | null;
        throw new Error(`Generación fallida: ${typeof err === 'object' ? err?.message : err || 'desconocido'}`);
      }
    }
    if (status !== 'done') throw new Error(`Estado inesperado del trabajo: ${status}`);
    wav = await fetchWithTimeout(`${base}/v1/jobs/${encodeURIComponent(id)}/audio`, { headers: headersFor(svc) }, 120_000);
  } else if (jobsRes.status === 404) {
    // Servicio compatible sin cola: /v1/generate síncrono
    wav = await fetchWithTimeout(`${base}/v1/generate`, { method: 'POST', headers, body: JSON.stringify(payload) }, 900_000);
  } else {
    throw new Error(`Servicio de música respondió ${jobsRes.status}: ${(await jobsRes.text()).slice(0, 400)}`);
  }

  if (!wav.ok) throw new Error(`Descarga de audio falló: ${wav.status}: ${(await wav.text()).slice(0, 400)}`);
  return { buf: Buffer.from(await wav.arrayBuffer()), mimeType: wav.headers.get('content-type') || 'audio/wav' };
}

/** Música embebida (web): genera y devuelve data URL, sin crear medio. */
export async function generateMusicEmbed(body: { prompt: string; duration?: number; seconds?: number; model?: string; seed?: number }) {
  const { buf, mimeType } = await synthesizeMusic(body);
  return audioEmbed(buf, mimeType, 'stable-audio.wav');
}

/** stable-audio-3: genera y guarda como medio (lo usan las herramientas MCP). */
export async function generateMusic(ownerId: string, body: { prompt: string; duration?: number; seconds?: number; model?: string; seed?: number }) {
  const { buf, mimeType } = await synthesizeMusic(body);
  return saveAudioBuffer(buf, mimeType, 'stable-audio.wav', ownerId);
}

/**
 * Generación para la API web. Con `embed: true` (visor) devuelve el audio como data URL
 * para que la UI ofrezca Descargar y/o Agregar a medios por separado; sin `embed` (MCP)
 * guarda el audio como medio y devuelve el medio creado.
 */
export async function generateViaService(key: ServiceKey, ownerId: string, body: Record<string, unknown>, opts?: { embed?: boolean }) {
  const embed = opts?.embed === true;
  if (key === 'whisper') return transcribeWithWhisper(ownerId, String(body.mediaId || ''), {
    language: body.language ? String(body.language) : undefined,
    outputSrt: body.outputSrt !== false
  });
  if (key === 'tts') {
    const args = {
      text: String(body.text || ''), voice: body.voice ? String(body.voice) : undefined,
      language: body.language ? String(body.language) : undefined, speed: body.speed ? Number(body.speed) : undefined
    };
    return embed ? generateTtsEmbed(args) : generateTts(ownerId, args);
  }
  const margs = {
    prompt: String(body.prompt || ''),
    duration: body.duration ? Number(body.duration) : undefined,
    seconds: body.seconds ? Number(body.seconds) : undefined,
    model: body.model ? String(body.model) : undefined,
    seed: body.seed ? Number(body.seed) : undefined
  };
  return embed ? generateMusicEmbed(margs) : generateMusic(ownerId, margs);
}

// --- Subtítulos → audio (TTS con tiempos) ---

export interface SubtitleTtsCue { startMs: number; endMs: number; text: string }
export interface SubtitleTtsAdjustment {
  index: number;
  text: string;
  startMs: number;
  endMs: number;
  generatedMs: number;
  windowMs: number;
  speed: number;
}
export interface SubtitleTtsResult {
  dataUrl: string;
  mimeType: string;
  filename: string;
  size: number;
  durationMs: number;
  cueCount: number;
  adjustments: SubtitleTtsAdjustment[];
}

/** Tope de aceleración (atempo). Evita velocidades absurdas; si aún no encaja, se reporta. */
const TTS_MAX_SPEED = 16;

/** Fecha/hora actual en formato yyyyMMdd_HHmmss (hora local del servidor). */
function stampYyyyMmMmDdHhMmSs(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

async function probeDurationMs(file: string): Promise<number> {
  try {
    const probe = await probeMedia(file);
    return Math.round(Number((probe.format as Record<string, unknown>)?.duration || 0) * 1000);
  } catch {
    return 0;
  }
}

/**
 * Genera un ÚNICO audio a partir de los subtítulos: cada frase se locuta con TTS y se coloca en
 * su startMs (silencio entre frases según los timestamps). Si una locución dura más que su hueco
 * [startMs, endMs], se acelera con `atempo` para que encaje; se devuelven los ajustes aplicados
 * para que el usuario los revise y, si quiere, edite esos subtítulos y regenere.
 */
interface SubtitleTtsCore {
  buffer: Buffer;
  mimeType: string;
  filename: string;
  durationMs: number;
  cueCount: number;
  adjustments: SubtitleTtsAdjustment[];
}

async function runSubtitleTts(
  cues: SubtitleTtsCue[],
  opts: { voice?: string; language?: string; speed?: number } = {},
  onProgress?: (done: number, total: number) => void
): Promise<SubtitleTtsCore> {
  const services = await getServices();
  if (!services.tts.enabled) throw new Error('El servicio TTS está desactivado');

  const valid = cues
    .map((c) => ({ startMs: Math.max(0, Math.round(c.startMs)), endMs: Math.max(0, Math.round(c.endMs)), text: String(c.text || '').trim() }))
    .filter((c) => c.text && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs);
  if (!valid.length) throw new Error('No hay subtítulos válidos para locutar');

  const tmpFiles: string[] = [];
  try {
    // 1) Locutar cada frase y medir su duración real
    interface Part { file: string; startMs: number; windowMs: number; index: number; text: string; generatedMs: number }
    const parts: Part[] = [];
    for (let i = 0; i < valid.length; i++) {
      const c = valid[i];
      const { buf } = await synthesizeTts({ text: c.text, voice: opts.voice, language: opts.language, speed: opts.speed });
      const file = path.join(config.tmpDir, `tts_c${i}_${crypto.randomUUID()}.wav`);
      fs.writeFileSync(file, buf);
      tmpFiles.push(file);
      parts.push({ file, startMs: c.startMs, windowMs: c.endMs - c.startMs, index: i, text: c.text, generatedMs: await probeDurationMs(file) });
      onProgress?.(i + 1, valid.length);
    }

    // 2) Acelerar las que no caben en su hueco, registrando el ajuste
    const adjustments: SubtitleTtsAdjustment[] = [];
    for (const part of parts) {
      if (part.generatedMs > 0 && part.generatedMs > part.windowMs) {
        const speed = Math.min(part.generatedMs / part.windowMs, TTS_MAX_SPEED);
        const out = path.join(config.tmpDir, `tts_f${part.index}_${crypto.randomUUID()}.wav`);
        tmpFiles.push(out);
        await runProcess('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', part.file, '-filter:a', `atempo=${speed.toFixed(4)}`, out]);
        part.file = out;
        adjustments.push({
          index: part.index, text: part.text, startMs: part.startMs, endMs: part.startMs + part.windowMs,
          generatedMs: part.generatedMs, windowMs: part.windowMs, speed: Math.round(speed * 100) / 100
        });
      }
    }

    // 3) Montar el audio único: cada frase con adelay a su startMs + silencio hasta el final
    let totalMs = 500;
    for (const c of valid) totalMs = Math.max(totalMs, c.endMs);
    for (const part of parts) totalMs = Math.max(totalMs, part.startMs + (await probeDurationMs(part.file)));

    const args: string[] = ['-y', '-hide_banner', '-loglevel', 'error'];
    const chains: string[] = [];
    parts.forEach((part, i) => {
      args.push('-i', part.file);
      chains.push(`[${i}:a]adelay=${Math.round(part.startMs)}:all=1,aresample=44100[a${i}]`);
    });
    const mixLabels = parts.map((_, i) => `[a${i}]`);
    chains.push(`anullsrc=r=44100:cl=mono:d=${(totalMs / 1000).toFixed(3)}[sil]`);
    mixLabels.push('[sil]');
    chains.push(`${mixLabels.join('')}amix=inputs=${mixLabels.length}:normalize=0:duration=longest[aout]`);
    args.push('-filter_complex', chains.join(';'));
    const output = path.join(config.tmpDir, `tts_out_${crypto.randomUUID()}.mp3`);
    tmpFiles.push(output);
    args.push('-map', '[aout]', '-c:a', 'libmp3lame', '-b:a', '192k', '-ar', '44100', '-ac', '1', output);
    await runProcess('ffmpeg', args);

    // 4) Buffer final + nombre de archivo con fecha/hora
    const outBuf = fs.readFileSync(output);
    const filename = `subtitulos_${stampYyyyMmMmDdHhMmSs()}.mp3`;
    return {
      buffer: outBuf,
      mimeType: 'audio/mpeg',
      filename,
      durationMs: await probeDurationMs(output) || totalMs,
      cueCount: valid.length,
      adjustments
    };
  } finally {
    for (const f of tmpFiles) { try { if (fs.existsSync(f)) fs.unlinkSync(f); } catch { /* ignore */ } }
  }
}

/** Web: genera el audio desde subtítulos y lo devuelve como data URL (previsualizar/descargar/agregar). */
export async function generateTtsFromSubtitles(
  cues: SubtitleTtsCue[],
  opts: { voice?: string; language?: string; speed?: number } = {},
  onProgress?: (done: number, total: number) => void
): Promise<SubtitleTtsResult> {
  const core = await runSubtitleTts(cues, opts, onProgress);
  return {
    dataUrl: `data:${core.mimeType};base64,${core.buffer.toString('base64')}`,
    mimeType: core.mimeType,
    filename: core.filename,
    size: core.buffer.length,
    durationMs: core.durationMs,
    cueCount: core.cueCount,
    adjustments: core.adjustments
  };
}

/** MCP: genera el audio desde subtítulos y lo guarda como medio de audio del proyecto. */
export async function generateTtsFromSubtitlesMedia(
  ownerId: string,
  cues: SubtitleTtsCue[],
  opts: { voice?: string; language?: string; speed?: number } = {},
  onProgress?: (done: number, total: number) => void
) {
  const core = await runSubtitleTts(cues, opts, onProgress);
  const media = await saveAudioBuffer(core.buffer, core.mimeType, core.filename, ownerId);
  return { media, filename: core.filename, durationMs: core.durationMs, cueCount: core.cueCount, adjustments: core.adjustments };
}

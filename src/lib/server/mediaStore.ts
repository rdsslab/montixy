import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { getModels } from './db';
import { config } from './config';
import { extractThumbnail, makeImagePreview, probeMedia } from './ffmpeg';
import { enqueueProxy, needsProxy } from './proxyQueue';
import { serializeMedia } from './serialize';
import { hashFile } from './hash';

type MediaKind = 'video' | 'audio' | 'image' | 'subtitle' | 'other';

function detectKind(mime: string, name: string): MediaKind {
  const ext = path.extname(name).toLowerCase();
  if (mime.startsWith('video/') || ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) return 'audio';
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'image';
  if (ext === '.srt' || ext === '.vtt' || mime.includes('subrip')) return 'subtitle';
  return 'other';
}

export interface MediaUploadResult {
  media?: ReturnType<typeof serializeMedia>;
  duplicate?: string; // originalName del medio ya existente con el mismo contenido
}

function targetStoragePath(originalName: string): string {
  const ext = path.extname(originalName).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
  return path.join(config.uploadsDir, `${crypto.randomUUID()}${ext}`);
}

/** Finaliza un archivo ya escrito en disco: hash + dedup por contenido, sonda de duración/resolución,
 *  miniatura (video / imagen grande), fila Media y proxy si procede. Espeja al endpoint web de subida. */
export async function finalizeMedia(ownerId: string, storagePath: string, originalName: string, mimeType: string): Promise<MediaUploadResult> {
  const { Media } = getModels();
  const size = fs.statSync(storagePath).size;
  if (!size) { try { fs.unlinkSync(storagePath); } catch { /* ignore */ } throw new Error('El archivo está vacío'); }

  const contentHash = await hashFile(storagePath);
  const existing = await Media.findOne({ where: { ownerId, contentHash } });
  if (existing) { try { fs.unlinkSync(storagePath); } catch { /* ignore */ } return { duplicate: existing.originalName }; }

  const kind = detectKind(mimeType, originalName);
  let duration = 0;
  let width: number | null = null;
  let height: number | null = null;
  let probe: Record<string, unknown> | null = null;
  let previewPath: string | null = null;

  if (kind === 'video' || kind === 'audio') {
    try {
      probe = await probeMedia(storagePath);
      duration = Number((probe.format as Record<string, unknown>)?.duration || 0);
      const vs = ((probe.streams as Record<string, unknown>[]) || []).find((s) => s.codec_type === 'video');
      if (vs) { width = Number(vs.width) || null; height = Number(vs.height) || null; }
    } catch { /* sonda opcional */ }
  } else if (kind === 'image' && size > 2 * 1024 * 1024) {
    const out = path.join(config.thumbsDir, `${crypto.randomUUID()}.jpg`);
    try { await makeImagePreview(storagePath, out); previewPath = path.join('thumbs', path.basename(out)); }
    catch { if (fs.existsSync(out)) fs.unlinkSync(out); }
  }
  if (kind === 'video' && duration === 0) {
    const out = path.join(config.thumbsDir, `${crypto.randomUUID()}.jpg`);
    try { await extractThumbnail(storagePath, out, 0); previewPath = path.join('thumbs', path.basename(out)); }
    catch { /* sin miniatura */ }
  }

  const row = await Media.create({
    ownerId, filename: path.basename(storagePath), originalName: path.basename(originalName), kind,
    mimeType: mimeType || 'application/octet-stream', size, storagePath,
    duration, width, height, probe, previewPath, contentHash
  });
  if (kind === 'video' && needsProxy(row)) enqueueProxy(row.id);
  return { media: serializeMedia(row) };
}

/** Sube un archivo desde una ruta del filesystem del servidor (lo copia; el original queda donde está). */
export async function uploadMediaFromPath(ownerId: string, sourcePath: string, originalName?: string, mimeType?: string): Promise<MediaUploadResult> {
  if (!fs.existsSync(sourcePath)) throw new Error(`No existe el archivo en el filesystem del servidor: ${sourcePath}. Si Montixy corre en Docker, la ruta debe estar dentro de un volumen montado en el contenedor; en ese caso usa también url (descarga) o base64 (contenido inline).`);
  const st = fs.statSync(sourcePath);
  if (!st.isFile()) throw new Error(`No es un archivo: ${sourcePath}`);
  const name = originalName ? path.basename(originalName) : path.basename(sourcePath);
  const dest = targetStoragePath(name);
  await fsp.copyFile(sourcePath, dest);
  return finalizeMedia(ownerId, dest, name, mimeType || '');
}

/** Sube descargando una URL (streaming a disco, sin bufferizar en RAM). */
export async function uploadMediaFromUrl(ownerId: string, url: string, filename?: string, mimeType?: string, timeoutMs = 900_000): Promise<MediaUploadResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'follow' });
    if (!res.ok || !res.body) throw new Error(`La URL respondió ${res.status}`);
    const ct = (res.headers.get('content-type') || '').split(';')[0].trim();
    const cd = res.headers.get('content-disposition');
    const fromCd = cd ? /filename="?([^";]+)"?/i.exec(cd)?.[1] : undefined;
    let name = filename || fromCd;
    if (!name) { try { name = path.basename(new URL(url).pathname) || 'download'; } catch { name = 'download'; } }
    if (!path.extname(name)) name += ct ? `.${ct.split('/')[1]?.split('+')[0] || 'bin'}` : '.bin';
    const dest = targetStoragePath(name);
    await pipeline(Readable.fromWeb(res.body as import('node:stream/web').ReadableStream), fs.createWriteStream(dest));
    return finalizeMedia(ownerId, dest, name, mimeType || ct);
  } finally {
    clearTimeout(timer);
  }
}

/** Sube desde contenido base64 (para archivos pequeños o cuando el agente ya tiene el contenido en memoria). */
export async function uploadMediaFromBase64(ownerId: string, base64: string, filename: string, mimeType?: string): Promise<MediaUploadResult> {
  if (!filename) throw new Error('filename es obligatorio al usar base64');
  const clean = base64.replace(/^data:[^;]+;base64,/, ''); // acepta data URL
  const buf = Buffer.from(clean, 'base64');
  if (!buf.length) throw new Error('El contenido base64 está vacío o es inválido');
  const name = path.basename(filename);
  const dest = targetStoragePath(name);
  fs.writeFileSync(dest, buf);
  return finalizeMedia(ownerId, dest, name, mimeType || '');
}
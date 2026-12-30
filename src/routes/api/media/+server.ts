import { json } from '@sveltejs/kit';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import Busboy from 'busboy';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { config } from '$lib/server/config';
import { requireApiUser } from '$lib/server/auth/guard';
import { extractThumbnail, makeImagePreview, probeMedia } from '$lib/server/ffmpeg';
import { enqueueProxy, needsProxy } from '$lib/server/proxyQueue';
import { serializeMedia } from '$lib/server/serialize';
import { hashFile } from '$lib/server/hash';

function detectKind(mime: string, name: string): 'video' | 'audio' | 'image' | 'subtitle' | 'other' {
  const ext = path.extname(name).toLowerCase();
  if (mime.startsWith('video/') || ['.mp4', '.webm', '.mov', '.mkv', '.avi', '.m4v'].includes(ext)) return 'video';
  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'].includes(ext)) return 'audio';
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'image';
  if (ext === '.srt' || ext === '.vtt' || mime.includes('subrip')) return 'subtitle';
  return 'other';
}

export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Media } = getModels();
  const rows = await Media.findAll({ where: { ownerId: user.id }, order: [['createdAt', 'DESC']] });
  return json(rows.map(serializeMedia));
};

/** Subida multipart en streaming a disco: no bufferiza el archivo completo en RAM. */
export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const ct = event.request.headers.get('content-type') || '';
  if (!ct.includes('multipart/form-data') || !event.request.body) {
    return json({ error: 'Se espera multipart/form-data' }, { status: 400 });
  }

  const { Media } = getModels();
  const created: ReturnType<typeof serializeMedia>[] = [];
  const duplicates: { name: string; matchedName: string }[] = [];
  const seenHashes = new Set<string>(); // dedup dentro del mismo lote de subida
  const filePromises: Promise<void>[] = [];

  const busboy = Busboy({ headers: { 'content-type': ct }, limits: { files: 20 } });
  busboy.on('file', (field: string, stream: NodeJS.ReadableStream, info: { filename: string; encoding: string; mimeType: string }) => {
    const filename = info?.filename || '';
    const mimeType = info?.mimeType || '';
    if (field !== 'files' || !filename) {
      stream.resume();
      return;
    }
    filePromises.push((async () => {
      const safeName = path.basename(filename).replace(/[\r\n]/g, '');
      const ext = path.extname(safeName).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
      const storageName = `${crypto.randomUUID()}${ext}`;
      const storagePath = path.join(config.uploadsDir, storageName);
      await pipeline(stream, fs.createWriteStream(storagePath));
      const size = fs.statSync(storagePath).size;
      if (!size) {
        fs.unlinkSync(storagePath);
        return;
      }
      // Dedup por contenido: SHA-256 del archivo. Si este usuario ya subió contenido
      // idéntico (aunque cambie el nombre), se omite para no duplicar en el servidor.
      const contentHash = await hashFile(storagePath);
      let matchedName: string | null = null;
      if (seenHashes.has(contentHash)) matchedName = '(otro archivo de esta subida)';
      else {
        const existing = await Media.findOne({ where: { ownerId: user.id, contentHash } });
        if (existing) matchedName = existing.originalName;
      }
      if (matchedName !== null) {
        fs.unlinkSync(storagePath);
        duplicates.push({ name: safeName, matchedName });
        return;
      }
      seenHashes.add(contentHash);
      const kind = detectKind(mimeType, safeName);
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
        } catch (e) { console.warn('ffprobe error', e); }
      } else if (kind === 'image' && size > 2 * 1024 * 1024) {
        // Miniatura reducida para no cargar imágenes de 20 MP en el visor
        const out = path.join(config.thumbsDir, `${crypto.randomUUID()}.jpg`);
        try {
          await makeImagePreview(storagePath, out);
          previewPath = path.join('thumbs', path.basename(out));
        } catch { if (fs.existsSync(out)) fs.unlinkSync(out); }
      }
      if (kind === 'video' && duration === 0) {
        try {
          const out = path.join(config.thumbsDir, `${crypto.randomUUID()}.jpg`);
          await extractThumbnail(storagePath, out, 0);
          previewPath = path.join('thumbs', path.basename(out));
        } catch { /* sin miniatura */ }
      }

      const row = await Media.create({
        ownerId: user.id, filename: storageName, originalName: safeName, kind,
        mimeType: mimeType || 'application/octet-stream', size,
        storagePath, duration, width, height, probe, previewPath, contentHash
      });
      created.push(serializeMedia(row));
      if (kind === 'video' && needsProxy(row)) enqueueProxy(row.id);
    })().catch((err) => console.error('Upload error:', err)));
  });

  const done = new Promise<void>((resolve, reject) => {
    busboy.on('error', reject);
    busboy.on('close', resolve);
  });

  Readable.fromWeb(event.request.body as import('node:stream/web').ReadableStream).pipe(busboy);
  await done;
  await Promise.all(filePromises);

  if (!created.length && !duplicates.length) return json({ error: 'No se recibieron archivos' }, { status: 400 });
  return json({ media: created, duplicates }, { status: 201 });
};

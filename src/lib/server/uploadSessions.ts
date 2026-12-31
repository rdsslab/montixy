import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from './config';
import { finalizeMedia } from './mediaStore';

/** Subida reanudable por fragmentos. Cada sesión vive en <tmpDir>/uploads/<uploadId>/ con un
 *  `meta.json` y un archivo por fragmento recibido (`<index>`, y `<index>.part` mientras se
 *  recibe). Al completar se concatenan los fragmentos en el almacenamiento de medios y se
 *  procesa con finalizeMedia (dedup, sonda, miniatura, proxy). */
const UPLOAD_ROOT = path.join(config.tmpDir, 'uploads');
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB
const MIN_CHUNK_SIZE = 1024 * 1024; // 1 MB
const MAX_CHUNK_SIZE = 64 * 1024 * 1024; // 64 MB
const SESSION_MAX_AGE_MS = 24 * 60 * 60 * 1000; // 24 h sin completar/abortar

interface UploadMeta {
  ownerId: string;
  filename: string;
  size: number;
  mimeType: string;
  chunkSize: number;
  chunkCount: number;
  createdAt: number;
}

const sessionDir = (id: string) => path.join(UPLOAD_ROOT, id);
const metaPath = (id: string) => path.join(sessionDir(id), 'meta.json');
const chunkPath = (id: string, index: number) => path.join(sessionDir(id), String(index));

function readMeta(id: string): UploadMeta | null {
  try { return JSON.parse(fs.readFileSync(metaPath(id), 'utf8')); } catch { return null; }
}
function receivedChunks(id: string, chunkCount: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < chunkCount; i++) if (fs.existsSync(chunkPath(id, i))) out.push(i);
  return out;
}

/** Borra sesiones abandonadas (más de 24 h) para no acumular disco. */
function pruneOld() {
  try {
    const now = Date.now();
    for (const id of fs.readdirSync(UPLOAD_ROOT)) {
      const meta = readMeta(id);
      if (!meta || now - meta.createdAt > SESSION_MAX_AGE_MS) fs.rmSync(sessionDir(id), { recursive: true, force: true });
    }
  } catch { /* sin directorio aún */ }
}

export interface InitUploadInput { filename: string; size: number; mimeType?: string; chunkSize?: number }

/** Crea una sesión de subida. Devuelve uploadId, tamaño de fragmento y total de fragmentos. */
export function initUpload(ownerId: string, input: InitUploadInput) {
  pruneOld();
  const filename = path.basename(String(input.filename || '')).replace(/[\r\n]/g, '');
  if (!filename) throw new Error('filename obligatorio');
  const size = Number(input.size);
  if (!Number.isFinite(size) || size <= 0) throw new Error('size debe ser un número mayor que 0');
  const chunkSize = Math.min(MAX_CHUNK_SIZE, Math.max(MIN_CHUNK_SIZE, Math.round(Number(input.chunkSize) || DEFAULT_CHUNK_SIZE)));
  const chunkCount = Math.max(1, Math.ceil(size / chunkSize));
  const id = crypto.randomUUID();
  fs.mkdirSync(sessionDir(id), { recursive: true });
  const meta: UploadMeta = { ownerId, filename, size: Math.round(size), mimeType: String(input.mimeType || ''), chunkSize, chunkCount, createdAt: Date.now() };
  fs.writeFileSync(metaPath(id), JSON.stringify(meta));
  return { uploadId: id, chunkSize, chunkCount, received: [] as number[] };
}

/** Estado de una sesión: fragmentos recibidos (para reanudar) y si está completa. */
export function getUploadStatus(ownerId: string, id: string) {
  const meta = readMeta(id);
  if (!meta) throw new Error('Subida no encontrada');
  if (meta.ownerId !== ownerId) throw new Error('No autorizado');
  const received = receivedChunks(id, meta.chunkCount);
  return {
    uploadId: id, filename: meta.filename, size: meta.size, chunkSize: meta.chunkSize,
    chunkCount: meta.chunkCount, received, complete: received.length === meta.chunkCount
  };
}

/** Guarda un fragmento (cuerpo crudo). Escribe a `<index>.part` y renombra al verificar el tamaño,
 *  de modo que un fragmento incompleto nunca cuente como recibido. */
export async function saveChunk(ownerId: string, id: string, index: number, body: ReadableStream): Promise<void> {
  const meta = readMeta(id);
  if (!meta) throw new Error('Subida no encontrada');
  if (meta.ownerId !== ownerId) throw new Error('No autorizado');
  if (!Number.isInteger(index) || index < 0 || index >= meta.chunkCount) throw new Error('Índice de fragmento fuera de rango');
  const dest = chunkPath(id, index);
  const part = `${dest}.part`;
  const expected = index === meta.chunkCount - 1 ? meta.size - index * meta.chunkSize : meta.chunkSize;
  try {
    await pipeline(Readable.fromWeb(body as import('node:stream/web').ReadableStream), fs.createWriteStream(part));
    const actual = fs.statSync(part).size;
    if (actual !== expected) { fs.unlinkSync(part); throw new Error(`Fragmento ${index} incompleto: ${actual} de ${expected} bytes`); }
    fs.renameSync(part, dest);
  } catch (err) {
    try { if (fs.existsSync(part)) fs.unlinkSync(part); } catch { /* ignore */ }
    throw err;
  }
}

/** Concatena los fragmentos (en orden) en el destino, fragmento a fragmento (memoria acotada al chunk). */
async function concatChunks(dir: string, chunkCount: number, target: string): Promise<void> {
  const out = await fsp.open(target, 'w');
  try {
    for (let i = 0; i < chunkCount; i++) {
      const buf = await fsp.readFile(path.join(dir, String(i)));
      await out.write(buf);
    }
  } finally {
    await out.close();
  }
}

/** Valida que estén todos los fragmentos, ensambla el archivo y lo procesa como medio. */
export async function completeUpload(ownerId: string, id: string) {
  const meta = readMeta(id);
  if (!meta) throw new Error('Subida no encontrada');
  if (meta.ownerId !== ownerId) throw new Error('No autorizado');
  const missing: number[] = [];
  for (let i = 0; i < meta.chunkCount; i++) if (!fs.existsSync(chunkPath(id, i))) missing.push(i);
  if (missing.length) {
    const shown = missing.slice(0, 20).join(', ');
    throw new Error(`Faltan ${missing.length} fragmento(s): ${shown}${missing.length > 20 ? '…' : ''}`);
  }
  const ext = path.extname(meta.filename).toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
  const storagePath = path.join(config.uploadsDir, `${crypto.randomUUID()}${ext}`);
  try {
    await concatChunks(sessionDir(id), meta.chunkCount, storagePath);
    const result = await finalizeMedia(ownerId, storagePath, meta.filename, meta.mimeType);
    fs.rmSync(sessionDir(id), { recursive: true, force: true });
    return result;
  } catch (err) {
    try { if (fs.existsSync(storagePath)) fs.unlinkSync(storagePath); } catch { /* ignore */ }
    throw err;
  }
}

/** Aborta una sesión y borra sus fragmentos. */
export function abortUpload(ownerId: string, id: string) {
  const meta = readMeta(id);
  if (meta && meta.ownerId !== ownerId) throw new Error('No autorizado');
  fs.rmSync(sessionDir(id), { recursive: true, force: true });
  return { aborted: true };
}
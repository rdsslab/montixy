import fs from 'node:fs';
import path from 'node:path';
import { getModels } from './db';
import { config } from './config';
import { generateProxy } from './ffmpeg';
import { acquireHeavySlot } from './jobLock';

interface Job { mediaId: string; force: boolean }
const queue: Job[] = [];
let processing = false;

export function needsProxy(media: { kind: string; duration: number; size: number | string; width: number | null; proxyPath: string | null; proxyStatus: string }): boolean {
  if (media.kind !== 'video' || media.proxyPath) return false;
  const size = Number(media.size) || 0;
  return media.duration > 90 || size > 100 * 1024 * 1024 || (media.width || 0) > 1280;
}

export function enqueueProxy(mediaId: string, force = false) {
  if (queue.some((j) => j.mediaId === mediaId)) return;
  queue.push({ mediaId, force });
  void processNext();
}

function processNext() {
  if (processing) return;
  const job = queue.shift();
  if (!job) return;
  processing = true;
  void (async () => {
    const release = await acquireHeavySlot(0);
    try {
      await runProxy(job);
    } catch (err) {
      console.error('Proxy error:', err);
    } finally {
      release();
      processing = false;
      if (queue.length) processNext();
    }
  })();
}

async function runProxy(job: Job) {
  const { Media } = getModels();
  const m = await Media.findByPk(job.mediaId);
  if (!m || m.kind !== 'video' || m.proxyStatus === 'ready' || m.proxyPath) return;
  if (!job.force && !needsProxy(m)) return;
  if (!fs.existsSync(m.storagePath)) return;

  const partial = path.join(config.proxiesDir, `${m.id}.partial.mp4`);
  const finalPath = path.join(config.proxiesDir, `${m.id}.mp4`);
  try {
    await m.update({ proxyStatus: 'running' });
    await generateProxy(m.storagePath, partial);
    fs.renameSync(partial, finalPath);
    await m.update({ proxyPath: finalPath, proxyStatus: 'ready' });
  } catch (err) {
    if (fs.existsSync(partial)) fs.unlinkSync(partial);
    await m.update({ proxyStatus: 'error' });
    throw err;
  }
}

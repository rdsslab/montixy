import { json } from '@sveltejs/kit';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { config } from '$lib/server/config';
import { requireApiUser } from '$lib/server/auth/guard';
import { extractThumbnail } from '$lib/server/ffmpeg';

export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Media } = getModels();
  const p = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!p) return json({ error: 'Proyecto no encontrado' }, { status: 404 });

  const ct = event.request.headers.get('content-type') || '';
  let filename = `${crypto.randomUUID()}.jpg`;
  let out = path.join(config.thumbsDir, filename);

  if (ct.includes('multipart/form-data')) {
    const form = await event.request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return json({ error: 'Archivo requerido' }, { status: 400 });
    const ext = path.extname(file.name).toLowerCase() || '.jpg';
    filename = `${crypto.randomUUID()}${ext}`;
    out = path.join(config.thumbsDir, filename);
    fs.writeFileSync(out, Buffer.from(await file.arrayBuffer()));
  } else {
    const body = await event.request.json().catch(() => ({}));
    const media = await Media.findOne({ where: { id: body.mediaId, ownerId: user.id } });
    if (!media) return json({ error: 'Medio no encontrado' }, { status: 400 });
    await extractThumbnail(media.storagePath, out, Number(body.atSeconds) || 0);
  }
  const thumbPath = path.join('thumbs', filename);
  await p.update({ thumbnailPath: thumbPath });
  return json({ thumbnailPath: thumbPath, thumbnailUrl: `/media/${thumbPath.replace(/\\/g, '/')}` });
};

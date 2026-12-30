import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { mediaUrl } from '$lib/server/serialize';

export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Track, Subtitle } = getModels();
  const rows = await Project.findAll({ where: { ownerId: user.id }, order: [['updatedAt', 'DESC']] });
  const items = await Promise.all(rows.map(async (p) => ({
    ...p.toJSON(),
    thumbnailUrl: mediaUrl(p.thumbnailPath),
    tracks: await Track.count({ where: { projectId: p.id } }),
    subtitles: await Subtitle.count({ where: { projectId: p.id } })
  })));
  return json(items);
};

export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const body = await event.request.json().catch(() => ({}));
  const name = String(body.name || 'Nuevo proyecto').trim();
  const { Project, Track } = getModels();
  const p = await Project.create({
    ownerId: user.id, name, title: body.title ?? name, description: body.description ?? '',
    tags: Array.isArray(body.tags) ? body.tags : [],
    width: body.width || 1920, height: body.height || 1080, fps: body.fps || 30
  });
  await Track.bulkCreate([
    { projectId: p.id, kind: 'video', name: 'V1', position: 0 },
    { projectId: p.id, kind: 'audio', name: 'A1', position: 0 },
    { projectId: p.id, kind: 'subtitle', name: 'Subtítulos', position: 0 }
  ]);
  return json(p, { status: 201 });
};

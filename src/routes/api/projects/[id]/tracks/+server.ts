import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';

export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Track } = getModels();
  const p = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!p) return json({ error: 'Proyecto no encontrado' }, { status: 404 });
  const body = await event.request.json().catch(() => ({}));
  const kind = ['video', 'audio', 'image', 'subtitle'].includes(body.kind) ? body.kind : 'video';
  const existing = await Track.count({ where: { projectId: p.id, kind } });
  const t = await Track.create({ projectId: p.id, kind, name: body.name || `${kind.toUpperCase()}${existing + 1}`, position: existing });
  return json(t, { status: 201 });
};

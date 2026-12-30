import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';

async function ownedTrack(trackId: string, userId: string) {
  const { Track, Project } = getModels();
  const t = await Track.findByPk(trackId);
  if (!t) return null;
  const p = await Project.findOne({ where: { id: t.projectId, ownerId: userId } });
  return p ? t : null;
}

export const PATCH: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const t = await ownedTrack(event.params.id, user.id);
  if (!t) return json({ error: 'Pista no encontrada' }, { status: 404 });
  const body = await event.request.json().catch(() => ({}));
  const fields: Record<string, unknown> = {};
  for (const k of ['name', 'position', 'muted', 'locked', 'hidden']) if (k in body) fields[k] = body[k];
  if ('kind' in body) {
    const kind = body.kind;
    if (!['video', 'audio', 'image', 'subtitle'].includes(kind)) return json({ error: 'Tipo de pista inválido' }, { status: 400 });
    fields.kind = kind;
  }
  await t.update(fields);
  return json(t);
};

export const DELETE: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const t = await ownedTrack(event.params.id, user.id);
  if (!t) return json({ error: 'Pista no encontrada' }, { status: 404 });
  await t.destroy();
  return json({ deleted: true });
};

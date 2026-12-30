import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { recalcProjectDuration } from '$lib/server/projectDuration';

async function ownedClip(clipId: string, userId: string) {
  const { Clip, Track, Project } = getModels();
  const clip = await Clip.findByPk(clipId);
  if (!clip) return null;
  const track = await Track.findByPk(clip.trackId);
  if (!track) return null;
  const p = await Project.findOne({ where: { id: track.projectId, ownerId: userId } });
  return p ? { clip, track, project: p } : null;
}

export const PATCH: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const owned = await ownedClip(event.params.id, user.id);
  if (!owned) return json({ error: 'Clip no encontrado' }, { status: 404 });
  const { clip } = owned;
  const body = await event.request.json().catch(() => ({}));

  if (body.splitAt !== undefined) {
    const at = Number(body.splitAt);
    const offset = at - clip.timelineStart;
    if (offset <= 0 || offset >= (clip.trimOut - clip.trimIn)) return json({ error: 'Punto de corte fuera del clip' }, { status: 400 });
    const splitTrim = clip.trimIn + offset;
    const { Clip } = getModels();
    const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = clip.toJSON();
    const right = await Clip.create({ ...rest, timelineStart: at, trimIn: splitTrim });
    await clip.update({ trimOut: splitTrim });
    await recalcProjectDuration(owned.project.id);
    return json({ left: clip, right });
  }

  const fields: Record<string, unknown> = {};
  for (const k of ['trackId', 'name', 'timelineStart', 'trimIn', 'trimOut', 'volume', 'opacity', 'x', 'y', 'scale', 'props']) {
    if (k in body) fields[k] = body[k];
  }
  if ('timelineStart' in fields) fields.timelineStart = Math.max(0, Number(fields.timelineStart));
  await clip.update(fields);
  await recalcProjectDuration(owned.project.id);
  return json(clip);
};

export const DELETE: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const owned = await ownedClip(event.params.id, user.id);
  if (!owned) return json({ error: 'Clip no encontrado' }, { status: 404 });
  await owned.clip.destroy();
  await recalcProjectDuration(owned.project.id);
  return json({ deleted: true });
};

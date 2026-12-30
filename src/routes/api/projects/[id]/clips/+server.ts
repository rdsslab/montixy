import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { recalcProjectDuration } from '$lib/server/projectDuration';

export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Track, Media, Clip } = getModels();
  const p = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!p) return json({ error: 'Proyecto no encontrado' }, { status: 404 });
  const body = await event.request.json().catch(() => ({}));
  const track = await Track.findOne({ where: { id: body.trackId, projectId: p.id } });
  const media = await Media.findOne({ where: { id: body.mediaId, ownerId: user.id } });
  if (!track || !media) return json({ error: 'Pista o medio no encontrado' }, { status: 400 });
  const trimIn = Math.max(0, Number(body.trimIn) || 0);
  const duration = media.duration > 0 ? media.duration : 5;
  const trimOut = Number(body.trimOut) > trimIn ? Number(body.trimOut) : trimIn + Math.min(duration, 10);
  const timelineStart = Math.max(0, Number(body.timelineStart) || 0);
  const clip = await Clip.create({
    trackId: track.id, mediaId: media.id, name: media.originalName, timelineStart, trimIn, trimOut,
    volume: body.volume ?? 1, opacity: body.opacity ?? 1
  });
  await recalcProjectDuration(p.id);
  return json(clip, { status: 201 });
};

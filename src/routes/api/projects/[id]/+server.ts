import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { mediaUrl, serializeMedia } from '$lib/server/serialize';

async function loadProject(id: string, userId: string) {
  const { Project, Track, Clip, Subtitle, Export, Media } = getModels();
  const project = await Project.findOne({ where: { id, ownerId: userId } });
  if (!project) return null;
  const tracks = await Track.findAll({ where: { projectId: id }, order: [['position', 'ASC'], ['createdAt', 'ASC']] });
  const trackIds = tracks.map((t) => t.id);
  const clips = trackIds.length ? await Clip.findAll({ where: { trackId: trackIds } }) : [];
  const mediaIds = clips.map((c) => c.mediaId).filter(Boolean) as string[];
  const mediaRows = mediaIds.length ? await Media.findAll({ where: { id: mediaIds } }) : [];
  const subtitles = await Subtitle.findAll({ where: { projectId: id }, order: [['startMs', 'ASC']] });
  const exports = await Export.findAll({ where: { projectId: id }, order: [['createdAt', 'DESC']] });
  return {
    project: { ...project.toJSON(), thumbnailUrl: mediaUrl(project.thumbnailPath) },
    tracks,
    clips,
    media: mediaRows.map(serializeMedia),
    subtitles,
    exports
  };
}

export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const data = await loadProject(event.params.id, user.id);
  if (!data) return json({ error: 'Proyecto no encontrado' }, { status: 404 });
  return json(data);
};

export const PATCH: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project } = getModels();
  const p = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!p) return json({ error: 'Proyecto no encontrado' }, { status: 404 });
  const body = await event.request.json().catch(() => ({}));
  const allowed = ['name', 'title', 'description', 'tags', 'thumbnailPath', 'duration', 'fps', 'width', 'height', 'settings'];
  const fields: Record<string, unknown> = {};
  for (const k of allowed) if (k in body) fields[k] = body[k];
  await p.update(fields);
  return json({ ...p.toJSON(), thumbnailUrl: mediaUrl(p.thumbnailPath) });
};

export const DELETE: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project } = getModels();
  const count = await Project.destroy({ where: { id: event.params.id, ownerId: user.id } });
  return json({ deleted: count > 0 });
};

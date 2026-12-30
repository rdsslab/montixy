import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { getPreset } from '$lib/server/ffmpeg';
import { enqueueExport } from '$lib/server/exportQueue';

export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Export } = getModels();
  return json(await Export.findAll({ where: { ownerId: user.id }, order: [['createdAt', 'DESC']] }));
};

export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const body = await event.request.json().catch(() => ({}));
  const { Project, Export } = getModels();
  const p = await Project.findOne({ where: { id: body.projectId, ownerId: user.id } });
  if (!p) return json({ error: 'Proyecto no encontrado' }, { status: 404 });
  const preset = getPreset(String(body.preset || 'yt-1080p'));
  if (!preset) return json({ error: 'Preset no válido' }, { status: 400 });
  const exp = await Export.create({ projectId: p.id, ownerId: user.id, preset: preset.id, format: preset.format });
  enqueueExport(exp.id);
  return json({ ...exp.toJSON(), downloadUrl: null }, { status: 201 });
};

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { enqueueProxy, needsProxy } from '$lib/server/proxyQueue';
import { mediaUrl, serializeMedia } from '$lib/server/serialize';

export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Media } = getModels();
  const m = await Media.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!m) return json({ error: 'Medio no encontrado' }, { status: 404 });
  return json({ ...serializeMedia(m), recommended: needsProxy(m) });
};

/** Fuerza/reintenta la generación del proxy de vista previa. */
export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Media } = getModels();
  const m = await Media.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!m) return json({ error: 'Medio no encontrado' }, { status: 404 });
  if (m.kind !== 'video') return json({ error: 'Solo vídeos tienen proxy' }, { status: 400 });
  if (!m.proxyPath && m.proxyStatus !== 'running') enqueueProxy(m.id, true);
  return json({ status: m.proxyStatus, proxyUrl: mediaUrl(m.proxyPath) });
};

import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { getUserFromBearer } from '$lib/server/auth';
import { serveFile } from '$lib/server/fileStream';

export const GET: RequestHandler = async (event) => {
  const user = event.locals.user || await getUserFromBearer(event.request.headers.get('authorization'));
  if (!user) return new Response('No autorizado', { status: 401 });
  const { Media } = getModels();
  const m = await Media.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!m) return new Response('No encontrado', { status: 404 });
  return serveFile(event.request, m.storagePath);
};

import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { getUserFromBearer } from '$lib/server/auth';
import { serveFile } from '$lib/server/fileStream';

export const GET: RequestHandler = async (event) => {
  const user = event.locals.user || await getUserFromBearer(event.request.headers.get('authorization'));
  if (!user) return new Response('No autorizado', { status: 401 });
  const { Export, Project } = getModels();
  const exp = await Export.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!exp || exp.status !== 'done' || !exp.outputPath) return new Response('No disponible', { status: 404 });
  const project = await Project.findByPk(exp.projectId);
  const safeName = (project?.title || project?.name || 'video').replace(/[^a-zA-Z0-9áéíóúñÁÉÍÓÚÑ _-]/g, '').trim() || 'video';
  return serveFile(event.request, exp.outputPath, `${safeName}.${exp.format}`);
};

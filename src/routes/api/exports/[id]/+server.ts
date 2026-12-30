import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';

export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Export } = getModels();
  const exp = await Export.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!exp) return json({ error: 'Exportación no encontrada' }, { status: 404 });
  return json({ ...exp.toJSON(), downloadUrl: exp.status === 'done' ? `/api/exports/${exp.id}/download` : null });
};

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireSuperAdmin } from '$lib/server/auth/guard';

export const DELETE: RequestHandler = async (event) => {
  await requireSuperAdmin(event);
  const { ApiToken } = getModels();
  const row = await ApiToken.findByPk(event.params.id);
  if (!row) return json({ error: 'Token no encontrado' }, { status: 404 });
  await row.update({ revokedAt: new Date() });
  return json({ revoked: true });
};

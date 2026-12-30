import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireSuperAdmin } from '$lib/server/auth/guard';
import { hashToken, newToken } from '$lib/server/auth';

export const GET: RequestHandler = async (event) => {
  await requireSuperAdmin(event);
  const { ApiToken } = getModels();
  const rows = await ApiToken.findAll({ attributes: ['id', 'name', 'createdBy', 'createdAt', 'lastUsedAt', 'revokedAt'], order: [['createdAt', 'DESC']] });
  return json(rows);
};

export const POST: RequestHandler = async (event) => {
  const admin = await requireSuperAdmin(event);
  const body = await event.request.json().catch(() => ({}));
  const name = String(body.name || '').trim();
  if (!name) return json({ error: 'Nombre del token obligatorio' }, { status: 400 });
  const { ApiToken } = getModels();
  const token = newToken(32);
  const row = await ApiToken.create({ name, tokenHash: hashToken(token), createdBy: admin.id, revokedAt: null });
  return json({ id: row.id, name: row.name, token, createdAt: row.createdAt }, { status: 201 });
};

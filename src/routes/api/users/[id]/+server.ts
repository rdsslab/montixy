import { json } from '@sveltejs/kit';
import bcrypt from 'bcryptjs';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireSuperAdmin } from '$lib/server/auth/guard';

export const PATCH: RequestHandler = async (event) => {
  const actor = await requireSuperAdmin(event);
  const { User } = getModels();
  const user = await User.findByPk(event.params.id);
  if (!user) return json({ error: 'Usuario no encontrado' }, { status: 404 });
  const body = await event.request.json().catch(() => ({}));
  if (user.id === actor.id && body.role === 'user') {
    return json({ error: 'No puedes quitarte el rol de superadministrador' }, { status: 400 });
  }
  if (body.password) await user.update({ passwordHash: await bcrypt.hash(String(body.password), 10) });
  if (body.role === 'user' || body.role === 'superadmin') await user.update({ role: body.role });
  return json({ id: user.id, username: user.username, role: user.role });
};

export const DELETE: RequestHandler = async (event) => {
  const actor = await requireSuperAdmin(event);
  if (actor.id === event.params.id) return json({ error: 'No puedes eliminar tu propia cuenta' }, { status: 400 });
  const { User } = getModels();
  const count = await User.destroy({ where: { id: event.params.id } });
  return json({ deleted: count > 0 });
};

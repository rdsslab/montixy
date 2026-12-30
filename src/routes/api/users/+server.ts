import { json } from '@sveltejs/kit';
import bcrypt from 'bcryptjs';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireSuperAdmin } from '$lib/server/auth/guard';

export const GET: RequestHandler = async (event) => {
  await requireSuperAdmin(event);
  const { User } = getModels();
  const rows = await User.findAll({ attributes: ['id', 'username', 'role', 'createdAt'], order: [['createdAt', 'ASC']] });
  return json(rows);
};

export const POST: RequestHandler = async (event) => {
  const admin = await requireSuperAdmin(event);
  const body = await event.request.json().catch(() => ({}));
  const username = String(body.username || '').trim();
  const password = String(body.password || '');
  const role = body.role === 'superadmin' ? 'superadmin' : 'user';
  if (!username || password.length < 4) return json({ error: 'Usuario y contraseña (mínimo 4 caracteres) son obligatorios' }, { status: 400 });
  const { User } = getModels();
  if (await User.findOne({ where: { username } })) return json({ error: 'El usuario ya existe' }, { status: 409 });
  const user = await User.create({ username, passwordHash: await bcrypt.hash(password, 10), role });
  return json({ id: user.id, username: user.username, role: user.role }, { status: 201 });
};

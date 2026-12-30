import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { authenticate, createSession } from '$lib/server/auth';

export const POST: RequestHandler = async ({ request, cookies }) => {
  const body = await request.json().catch(() => ({}));
  const user = await authenticate(String(body.username || ''), String(body.password || ''));
  if (!user) return json({ error: 'Usuario o contraseña incorrectos' }, { status: 401 });
  await createSession(user.id, cookies);
  return json({ id: user.id, username: user.username, role: user.role });
};

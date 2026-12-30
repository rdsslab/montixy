import { error, redirect } from '@sveltejs/kit';
import type { RequestEvent } from '@sveltejs/kit';
import type { UserInstance } from '../db/models';
import { getUserFromBearer } from './index';

export async function requireApiUser(event: RequestEvent): Promise<UserInstance> {
  const user = event.locals.user || (await getUserFromBearer(event.request.headers.get('authorization')));
  if (!user) throw error(401, 'No autorizado');
  return user;
}

export async function requireSuperAdmin(event: RequestEvent): Promise<UserInstance> {
  const user = await requireApiUser(event);
  if (user.role !== 'superadmin') throw error(403, 'Solo superadministrador');
  return user;
}

export function requirePageUser(event: RequestEvent): UserInstance {
  if (!event.locals.user) throw redirect(302, '/login');
  return event.locals.user;
}

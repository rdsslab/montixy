import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals }) => {
  return json(locals.user ? { id: locals.user.id, username: locals.user.username, role: locals.user.role } : null);
};

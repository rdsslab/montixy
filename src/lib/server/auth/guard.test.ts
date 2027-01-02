import { describe, it, expect } from 'vitest';
import type { RequestEvent } from '@sveltejs/kit';
import { requireApiUser, requireSuperAdmin, requirePageUser } from '$lib/server/auth/guard';

/** Mock mínimo de RequestEvent para la guarda (solo usa locals.user y el header Authorization). */
const makeEvent = (user: unknown = null, bearer: string | null = null) =>
  ({
    locals: { user },
    request: {
      headers: { get: (name: string) => (name === 'authorization' && bearer ? `Bearer ${bearer}` : null) }
    }
  }) as unknown as RequestEvent;

describe('auth/guard', () => {
  describe('requireApiUser', () => {
    it('throws 401 when no user', async () => {
      const event = makeEvent();
      await expect(requireApiUser(event)).rejects.toMatchObject({
        status: 401,
        body: { message: 'No autorizado' }
      });
    });

    it('returns user when in event.locals.user', async () => {
      const user = { id: 'u1', username: 'test', role: 'user' };
      const event = makeEvent(user);
      const result = await requireApiUser(event);
      expect(result).toBe(user);
    });
  });

  describe('requireSuperAdmin', () => {
    it('throws 403 when user is not superadmin', async () => {
      const user = { id: 'u1', username: 'test', role: 'user' };
      const event = makeEvent(user);
      await expect(requireSuperAdmin(event)).rejects.toMatchObject({
        status: 403,
        body: { message: 'Solo superadministrador' }
      });
    });

    it('returns user when superadmin', async () => {
      const user = { id: 'u1', username: 'admin', role: 'superadmin' };
      const event = makeEvent(user);
      const result = await requireSuperAdmin(event);
      expect(result).toBe(user);
    });
  });

  describe('requirePageUser', () => {
    it('throws redirect when no user', () => {
      const event = makeEvent();
      expect(() => requirePageUser(event)).toThrow();
      // SvelteKit redirect(302, '/login') throws an error with .status=302, .location='/login'
      try { requirePageUser(event); } catch (e) {
        const err = e as { status?: number; location?: string };
        expect(err.status).toBe(302);
        expect(err.location).toBe('/login');
      }
    });

    it('returns user when present', () => {
      const user = { id: 'u1', username: 'test' };
      const event = makeEvent(user);
      expect(requirePageUser(event)).toBe(user);
    });
  });
});

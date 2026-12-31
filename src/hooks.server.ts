import { redirect } from '@sveltejs/kit';
import { initDb } from '$lib/server/db';
import { getUserFromCookies, getUserFromBearer } from '$lib/server/auth';
import { resumeQueues } from '$lib/server/resumeJobs';
import { startBackupScheduler } from '$lib/server/backup';

const PUBLIC_PATHS = ['/login', '/api/auth/login', '/mcp', '/manifest.webmanifest', '/sw.js', '/icon.svg'];

export const handle = async ({ event, resolve }: { event: import('@sveltejs/kit').RequestEvent; resolve: (event: import('@sveltejs/kit').RequestEvent) => Promise<Response> }) => {
  await initDb();
  // Reencolar exportaciones/proxies pendientes o interrumpidos por un reinicio (una sola vez).
  await resumeQueues();
  // Arrancar el programador de copias de seguridad de la BD (una sola vez, no bloquea).
  startBackupScheduler();
  // Sesión por cookie O token de API (Authorization: Bearer). Sin esto, el guard de abajo
  // rechazaría toda petición /api con token antes de que requireApiUser pudiera usarlo.
  event.locals.user = (await getUserFromCookies(event.cookies)) || (await getUserFromBearer(event.request.headers.get('authorization')));

  const path = event.url.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + '/'));
  if (!isPublic && !event.locals.user) {
    if (path.startsWith('/api/')) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: { 'content-type': 'application/json' } });
    throw redirect(302, '/login');
  }
  return resolve(event);
};

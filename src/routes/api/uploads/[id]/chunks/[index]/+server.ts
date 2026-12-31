import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireApiUser } from '$lib/server/auth/guard';
import { saveChunk } from '$lib/server/uploadSessions';

/** Sube un fragmento. Cuerpo crudo (recommendado Content-Type: application/octet-stream, que no
 *  dispara la protección CSRF de SvelteKit sobre form-data). El índice va en la ruta. */
export const PUT: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  if (!event.request.body) return json({ error: 'Cuerpo vacío' }, { status: 400 });
  try {
    const index = Number(event.params.index);
    await saveChunk(user.id, event.params.id, index, event.request.body);
    return json({ ok: true, index });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
};
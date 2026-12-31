import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireApiUser } from '$lib/server/auth/guard';
import { completeUpload } from '$lib/server/uploadSessions';

/** Completa la subida: valida que estén todos los fragmentos, ensambla el archivo y lo crea como
 *  medio (dedup, sonda, miniatura, proxy). Devuelve { media } o { duplicate }. */
export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  try {
    const result = await completeUpload(user.id, event.params.id);
    if (result.duplicate) {
      return json({ duplicate: result.duplicate, message: `Ya existe un medio con el mismo contenido: ${result.duplicate}. No se duplicó.` });
    }
    return json({ media: result.media }, { status: 201 });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
};
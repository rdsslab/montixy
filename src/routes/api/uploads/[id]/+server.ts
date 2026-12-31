import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireApiUser } from '$lib/server/auth/guard';
import { getUploadStatus, abortUpload } from '$lib/server/uploadSessions';

/** Estado de una sesión de subida (qué fragmentos se han recibido, para reanudar). */
export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  try {
    return json(getUploadStatus(user.id, event.params.id));
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 404 });
  }
};

/** Aborta una sesión de subida y borra sus fragmentos. */
export const DELETE: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  try {
    return json(abortUpload(user.id, event.params.id));
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
};
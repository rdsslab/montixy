import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireApiUser } from '$lib/server/auth/guard';
import { initUpload } from '$lib/server/uploadSessions';

/** Inicia una subida reanudable. Body JSON { filename, size, mimeType?, chunkSize? }.
 *  Devuelve { uploadId, chunkSize, chunkCount, received }. Autenticación: cookie o Bearer. */
export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const body = await event.request.json().catch(() => ({})) as Record<string, unknown>;
  try {
    const result = initUpload(user.id, {
      filename: String(body.filename || ''),
      size: Number(body.size),
      mimeType: body.mimeType ? String(body.mimeType) : undefined,
      chunkSize: body.chunkSize ? Number(body.chunkSize) : undefined
    });
    return json(result, { status: 201 });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 400 });
  }
};
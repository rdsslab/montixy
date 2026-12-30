import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getServices, type ServiceKey } from '$lib/server/services';
import { generateViaService } from '$lib/server/services/clients';
import { requireApiUser } from '$lib/server/auth/guard';

export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const key = event.params.key as ServiceKey;
  if (!['whisper', 'tts', 'musicgen'].includes(key)) return json({ error: 'Servicio desconocido' }, { status: 404 });
  const services = await getServices();
  if (!services[key].enabled) {
    return json({ error: `Servicio ${key} desactivado: configura su URL primero` }, { status: 400 });
  }
  const body = await event.request.json().catch(() => ({}));
  try {
    // embed:true → el audio vuelve como data URL y la UI decide si descargarlo o agregarlo a medios
    const result = await generateViaService(key, user.id, body, { embed: true });
    return json(result, { status: 201 });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 });
  }
};

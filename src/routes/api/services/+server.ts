import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { getServices, type ServiceKey } from '$lib/server/services';

export const GET: RequestHandler = async (event) => {
  await requireApiUser(event);
  return json(await getServices());
};

export const PUT: RequestHandler = async (event) => {
  await requireApiUser(event);
  const body = await event.request.json().catch(() => ({}));
  const { ServiceConfig } = getModels();
  const keys: ServiceKey[] = ['whisper', 'tts', 'musicgen'];
  for (const key of keys) {
    if (!body[key]) continue;
    const item = body[key] as { url?: string; enabled?: boolean; options?: Record<string, unknown> };
    await ServiceConfig.upsert({
      key,
      url: String(item.url || '').trim(),
      enabled: Boolean(item.enabled),
      options: item.options || {}
    });
  }
  return json(await getServices());
};

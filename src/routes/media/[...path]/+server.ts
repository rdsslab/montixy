import path from 'node:path';
import type { RequestHandler } from './$types';
import { config } from '$lib/server/config';
import { serveFile } from '$lib/server/fileStream';

export const GET: RequestHandler = async (event) => {
  const rel = event.params.path;
  const safe = path.normalize(rel).replace(/^(\.\.[\/\\])+/, '');
  const filePath = path.resolve(config.dataDir, safe);
  if (!filePath.startsWith(config.dataDir)) return new Response('Prohibido', { status: 403 });
  return serveFile(event.request, filePath);
};

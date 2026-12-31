import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { requireSuperAdmin } from '$lib/server/auth/guard';
import { backupDatabase, listBackups, lastBackup } from '$lib/server/backup';
import { config } from '$lib/server/config';

/** Lista las copias de seguridad de la BD (solo superadmin). */
export const GET: RequestHandler = async (event) => {
  await requireSuperAdmin(event);
  return json({
    backups: listBackups(),
    last: lastBackup(),
    settings: { intervalHours: config.backup.intervalHours, keep: config.backup.keep, enabled: config.backup.enabled }
  });
};

/** Crea una copia de la BD ahora (solo superadmin). */
export const POST: RequestHandler = async (event) => {
  await requireSuperAdmin(event);
  try {
    const backup = await backupDatabase();
    return json({ backup }, { status: 201 });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
};
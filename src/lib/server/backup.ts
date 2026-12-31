import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { sequelize } from './db';

/** Copias de seguridad de la base de datos.
 *
 *  - SQLite: copia CONSISTENTE en línea con `VACUUM INTO` (snapshot sin bloquear escrituras).
 *  - Rotación: se conservan las `BACKUP_KEEP` más recientes.
 *  - Programación: cada `BACKUP_INTERVAL_HOURS` horas (una primera poco después de arrancar).
 *  Para una copia completa (BD + medios) está el script `scripts/backup.sh` (cron/manual). */
export interface BackupInfo { filename: string; path: string; size: number; createdAt: number }

const BACKUP_RE = /^app-\d{8}-\d{6}\.db$/;

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** Lista las copias existentes (más recientes primero). */
export function listBackups(): BackupInfo[] {
  if (!fs.existsSync(config.backup.dir)) return [];
  return fs
    .readdirSync(config.backup.dir)
    .filter((f) => BACKUP_RE.test(f))
    .map((f) => {
      const p = path.join(config.backup.dir, f);
      const st = fs.statSync(p);
      return { filename: f, path: p, size: st.size, createdAt: st.mtimeMs };
    })
    .sort((a, b) => b.createdAt - a.createdAt);
}

/** Crea una copia de la BD y rota las antiguas. Devuelve la copia creada. */
export async function backupDatabase(): Promise<BackupInfo> {
  if (config.dialect !== 'sqlite') {
    throw new Error('Backup automático solo implementado para SQLite; en PostgreSQL usa pg_dump (ver scripts/backup.sh)');
  }
  fs.mkdirSync(config.backup.dir, { recursive: true });
  const dest = path.join(config.backup.dir, `app-${stamp()}.db`);
  // VACUUM INTO produce un snapshot consistente del archivo (seguro aunque haya escrituras).
  await sequelize.query(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  // Rotación: borra las que exceden BACKUP_KEEP (las más antiguas).
  for (const b of listBackups().slice(Math.max(1, config.backup.keep))) {
    try { fs.unlinkSync(b.path); } catch { /* ignore */ }
  }
  const st = fs.statSync(dest);
  return { filename: path.basename(dest), path: dest, size: st.size, createdAt: st.mtimeMs };
}

/** Última copia (o null si no hay ninguna). */
export function lastBackup(): BackupInfo | null {
  return listBackups()[0] || null;
}

let schedulerStarted = false;
/** Arranca el programador de copias (una sola vez). No bloquea el arranque. */
export function startBackupScheduler(): void {
  if (schedulerStarted || !config.backup.enabled || config.backup.intervalHours <= 0) return;
  schedulerStarted = true;
  const run = () => {
    backupDatabase()
      .then((b) => console.log(`[backup] copia creada: ${b.filename} (${Math.round(b.size / 1024)} KB)`))
      .catch((e) => console.warn('[backup] error creating backup', e));
  };
  // Primera copia poco después de arrancar (para que una instalación nueva no espere un intervalo).
  setTimeout(run, 60_000).unref?.();
  setInterval(run, config.backup.intervalHours * 3600_000).unref?.();
}
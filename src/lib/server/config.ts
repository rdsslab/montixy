import path from 'node:path';
import fs from 'node:fs';

const dataDir = path.resolve(process.env.DATA_DIR || './data');

export const config = {
  dataDir,
  dbPath: path.join(dataDir, 'app.db'),
  uploadsDir: path.join(dataDir, 'media'),
  thumbsDir: path.join(dataDir, 'thumbs'),
  exportsDir: path.join(dataDir, 'exports'),
  proxiesDir: path.join(dataDir, 'proxies'),
  tmpDir: path.join(dataDir, 'tmp'),
  databaseUrl: process.env.DATABASE_URL || '',
  dialect: (process.env.DB_DIALECT || (process.env.DATABASE_URL ? 'postgres' : 'sqlite')) as 'sqlite' | 'postgres',
  adminUser: process.env.ADMIN_USER || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'changeme',
  sessionSecret: process.env.SESSION_SECRET || 'dev-insecure-secret-change-me',
  mcpToken: process.env.MCP_TOKEN || '',
  services: {
    whisperUrl: (process.env.WHISPER_URL || '').replace(/\/$/, ''),
    ttsUrl: (process.env.TTS_URL || '').replace(/\/$/, ''),
    musicgenUrl: (process.env.MUSICGEN_URL || '').replace(/\/$/, '')
  },
  /** Copias de seguridad de la base de datos (programadas + manuales). */
  backup: {
    dir: process.env.BACKUP_DIR || path.join(dataDir, 'backups'),
    intervalHours: Number(process.env.BACKUP_INTERVAL_HOURS || 6),
    keep: Number(process.env.BACKUP_KEEP || 7),
    enabled: process.env.BACKUP_ENABLED !== 'false'
  }
};

export function ensureDirs() {
  for (const dir of [dataDir, config.uploadsDir, config.thumbsDir, config.exportsDir, config.proxiesDir, config.tmpDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

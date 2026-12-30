import { DataTypes, Sequelize } from 'sequelize';
import fs from 'node:fs';
import { config, ensureDirs } from '../config';
import { hashFile } from '../hash';
import { defineModels, type Models } from './models';

ensureDirs();

export const sequelize = config.dialect === 'postgres' && config.databaseUrl
  ? new Sequelize(config.databaseUrl, {
      dialect: 'postgres',
      logging: false,
      pool: { max: 5, min: 0, idle: 10000 }
    })
  : new Sequelize({
      dialect: 'sqlite',
      storage: config.dbPath,
      logging: false
    });

let models: Models | null = null;

export function getModels(): Models {
  if (!models) models = defineModels(sequelize);
  return models;
}

let initPromise: Promise<void> | null = null;
export function initDb(): Promise<void> {
  if (!initPromise) {
    initPromise = (async () => {
      const m = getModels();
      await sequelize.sync();
      await migrateColumns();
      await seedSuperAdmin(m);
      // Hashes de medios existentes en segundo plano (no bloquea el arranque).
      void backfillMediaHashes().catch((e) => console.warn('backfill hashes', e));
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

/** Añade columnas nuevas a tablas existentes (sequelize.sync no altera tablas ya creadas). */
async function migrateColumns() {
  const qi = sequelize.getQueryInterface();
  const desc = await qi.describeTable('Media');
  const newCols = {
    proxyPath: { type: DataTypes.TEXT, allowNull: true },
    proxyStatus: { type: DataTypes.STRING(20), allowNull: true, defaultValue: 'none' },
    previewPath: { type: DataTypes.TEXT, allowNull: true },
    contentHash: { type: DataTypes.STRING(64), allowNull: true }
  };
  for (const [name, def] of Object.entries(newCols)) {
    if (!(name in desc)) await qi.addColumn('Media', name, def);
  }
}

/** Calcula el hash SHA-256 de los medios que aún no lo tienen (para el dedup por contenido).
 *  Se ejecuta en segundo plano al arrancar; no bloquea el inicio. */
async function backfillMediaHashes() {
  const { Media } = getModels();
  const rows = await Media.findAll({ where: { contentHash: null } });
  for (const row of rows) {
    try {
      if (row.storagePath && fs.existsSync(row.storagePath)) {
        const h = await hashFile(row.storagePath);
        await row.update({ contentHash: h });
      }
    } catch (e) { console.warn('backfill hash error', e); }
  }
}

async function seedSuperAdmin(m: Models) {
  const { User } = m;
  const existing = await User.findOne({ where: { role: 'superadmin' } });
  if (!existing) {
    await User.create({
      username: config.adminUser,
      passwordHash: await import('bcryptjs').then((b) => b.hash(config.adminPassword, 10)),
      role: 'superadmin'
    });
  }
}

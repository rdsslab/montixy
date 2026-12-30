import { DataTypes, Sequelize } from 'sequelize';
import { config, ensureDirs } from '../config';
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
    previewPath: { type: DataTypes.TEXT, allowNull: true }
  };
  for (const [name, def] of Object.entries(newCols)) {
    if (!(name in desc)) await qi.addColumn('Media', name, def);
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

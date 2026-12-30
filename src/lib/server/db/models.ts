import { DataTypes, type Sequelize, type Model, type ModelStatic, type Optional } from 'sequelize';

export interface UserAttrs {
  id: string;
  username: string;
  passwordHash: string;
  role: 'superadmin' | 'user';
  createdAt?: Date;
  updatedAt?: Date;
}
export type UserCreation = Optional<UserAttrs, 'id' | 'role'>;
export interface UserInstance extends Model<UserAttrs, UserCreation>, UserAttrs {}

export interface SessionAttrs {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: Date;
  createdAt?: Date;
  updatedAt?: Date;
}
export type SessionCreation = Optional<SessionAttrs, 'id'>;
export interface SessionInstance extends Model<SessionAttrs, SessionCreation>, SessionAttrs {}

export interface ApiTokenAttrs {
  id: string;
  name: string;
  tokenHash: string;
  createdBy: string;
  revokedAt: Date | null;
  lastUsedAt: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}
export type ApiTokenCreation = Optional<ApiTokenAttrs, 'id' | 'revokedAt' | 'lastUsedAt'>;
export interface ApiTokenInstance extends Model<ApiTokenAttrs, ApiTokenCreation>, ApiTokenAttrs {}

export interface MediaAttrs {
  id: string;
  ownerId: string;
  filename: string;
  originalName: string;
  kind: 'video' | 'audio' | 'image' | 'subtitle' | 'other';
  mimeType: string;
  size: number;
  storagePath: string;
  duration: number;
  width: number | null;
  height: number | null;
  probe: Record<string, unknown> | null;
  proxyPath: string | null;
  proxyStatus: 'none' | 'queued' | 'running' | 'ready' | 'error';
  previewPath: string | null;
  contentHash: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}
export type MediaCreation = Optional<MediaAttrs, 'id' | 'size' | 'duration' | 'width' | 'height' | 'probe' | 'proxyPath' | 'proxyStatus' | 'previewPath' | 'contentHash'>;
export interface MediaInstance extends Model<MediaAttrs, MediaCreation>, MediaAttrs {}

export interface ProjectAttrs {
  id: string;
  ownerId: string;
  name: string;
  title: string;
  description: string;
  tags: string[];
  thumbnailPath: string | null;
  duration: number;
  fps: number;
  width: number;
  height: number;
  settings: Record<string, unknown>;
  createdAt?: Date;
  updatedAt?: Date;
}
export type ProjectCreation = Optional<ProjectAttrs, 'id' | 'title' | 'description' | 'tags' | 'thumbnailPath' | 'duration' | 'fps' | 'width' | 'height' | 'settings'>;
export interface ProjectInstance extends Model<ProjectAttrs, ProjectCreation>, ProjectAttrs {}

export interface TrackAttrs {
  id: string;
  projectId: string;
  kind: 'video' | 'audio' | 'image' | 'subtitle';
  name: string;
  position: number;
  muted: boolean;
  locked: boolean;
  hidden: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}
export type TrackCreation = Optional<TrackAttrs, 'id' | 'position' | 'muted' | 'locked' | 'hidden'>;
export interface TrackInstance extends Model<TrackAttrs, TrackCreation>, TrackAttrs {}

export interface ClipAttrs {
  id: string;
  trackId: string;
  mediaId: string | null;
  name: string;
  timelineStart: number;
  trimIn: number;
  trimOut: number;
  volume: number;
  opacity: number;
  x: number;
  y: number;
  scale: number;
  text: string | null;
  props: Record<string, unknown>;
  createdAt?: Date;
  updatedAt?: Date;
}
export type ClipCreation = Optional<ClipAttrs, 'id' | 'mediaId' | 'name' | 'timelineStart' | 'trimIn' | 'trimOut' | 'volume' | 'opacity' | 'x' | 'y' | 'scale' | 'text' | 'props'>;
export interface ClipInstance extends Model<ClipAttrs, ClipCreation>, ClipAttrs {}

export interface SubtitleAttrs {
  id: string;
  projectId: string;
  trackId: string | null;
  order: number;
  startMs: number;
  endMs: number;
  text: string;
  createdAt?: Date;
  updatedAt?: Date;
}
export type SubtitleCreation = Optional<SubtitleAttrs, 'id' | 'trackId' | 'order' | 'text'>;
export interface SubtitleInstance extends Model<SubtitleAttrs, SubtitleCreation>, SubtitleAttrs {}

export interface ExportAttrs {
  id: string;
  projectId: string;
  ownerId: string;
  preset: string;
  format: 'mp4' | 'webm' | 'm4a' | 'mp3';
  status: 'queued' | 'running' | 'done' | 'error';
  progress: number;
  outputPath: string | null;
  error: string | null;
  createdAt?: Date;
  updatedAt?: Date;
}
export type ExportCreation = Optional<ExportAttrs, 'id' | 'status' | 'progress' | 'outputPath' | 'error'>;
export interface ExportInstance extends Model<ExportAttrs, ExportCreation>, ExportAttrs {}

export interface ServiceConfigAttrs {
  key: 'whisper' | 'tts' | 'musicgen';
  url: string;
  enabled: boolean;
  options: Record<string, unknown>;
  createdAt?: Date;
  updatedAt?: Date;
}
export type ServiceConfigCreation = Optional<ServiceConfigAttrs, 'url' | 'enabled' | 'options'>;
export interface ServiceConfigInstance extends Model<ServiceConfigAttrs, ServiceConfigCreation>, ServiceConfigAttrs {}

export interface Models {
  User: ModelStatic<UserInstance>;
  Session: ModelStatic<SessionInstance>;
  ApiToken: ModelStatic<ApiTokenInstance>;
  Media: ModelStatic<MediaInstance>;
  Project: ModelStatic<ProjectInstance>;
  Track: ModelStatic<TrackInstance>;
  Clip: ModelStatic<ClipInstance>;
  Subtitle: ModelStatic<SubtitleInstance>;
  Export: ModelStatic<ExportInstance>;
  ServiceConfig: ModelStatic<ServiceConfigInstance>;
}

const idType = { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true };
const isPostgres = process.env.DB_DIALECT === 'postgres' || Boolean(process.env.DATABASE_URL);
const jsonType = isPostgres ? DataTypes.JSONB : DataTypes.TEXT;
function jsonField(name: string, defaultValue: unknown): any {
  return isPostgres
    ? { type: jsonType, defaultValue }
    : {
        type: jsonType,
        defaultValue: JSON.stringify(defaultValue),
        get() {
          const v = (this as any).getDataValue(name);
          if (v === null || v === undefined) return defaultValue;
          return typeof v === 'string' ? JSON.parse(v) : v;
        },
        set(v: unknown) {
          (this as any).setDataValue(name, typeof v === 'string' ? v : JSON.stringify(v));
        }
      };
}

export function defineModels(sequelize: Sequelize): Models {
  const opts = { sequelize, timestamps: true };

  const User = sequelize.define<UserInstance, UserCreation>('User', {
    id: idType,
    username: { type: DataTypes.STRING(100), unique: true, allowNull: false },
    passwordHash: { type: DataTypes.STRING(255), allowNull: false },
    role: { type: DataTypes.ENUM('superadmin', 'user'), defaultValue: 'user', allowNull: false }
  }, opts);

  const Session = sequelize.define<SessionInstance, SessionCreation>('Session', {
    id: idType,
    tokenHash: { type: DataTypes.STRING(128), unique: true, allowNull: false },
    userId: { type: DataTypes.UUID, allowNull: false },
    expiresAt: { type: DataTypes.DATE, allowNull: false }
  }, opts);

  const ApiToken = sequelize.define<ApiTokenInstance, ApiTokenCreation>('ApiToken', {
    id: idType,
    name: { type: DataTypes.STRING(200), allowNull: false },
    tokenHash: { type: DataTypes.STRING(128), unique: true, allowNull: false },
    createdBy: { type: DataTypes.UUID, allowNull: false },
    revokedAt: { type: DataTypes.DATE, allowNull: true },
    lastUsedAt: { type: DataTypes.DATE, allowNull: true }
  }, opts);

  const Media = sequelize.define<MediaInstance, MediaCreation>('Media', {
    id: idType,
    ownerId: { type: DataTypes.UUID, allowNull: false },
    filename: { type: DataTypes.STRING(255), allowNull: false },
    originalName: { type: DataTypes.STRING(255), allowNull: false },
    kind: { type: DataTypes.ENUM('video', 'audio', 'image', 'subtitle', 'other'), allowNull: false },
    mimeType: { type: DataTypes.STRING(120), allowNull: false },
    size: { type: DataTypes.BIGINT, allowNull: false, defaultValue: 0 },
    storagePath: { type: DataTypes.TEXT, allowNull: false },
    duration: { type: DataTypes.FLOAT, allowNull: false, defaultValue: 0 },
    width: { type: DataTypes.INTEGER, allowNull: true },
    height: { type: DataTypes.INTEGER, allowNull: true },
    probe: { ...jsonField('probe', null), allowNull: true },
    proxyPath: { type: DataTypes.TEXT, allowNull: true },
    proxyStatus: { type: DataTypes.STRING(20), defaultValue: 'none' },
    previewPath: { type: DataTypes.TEXT, allowNull: true },
    contentHash: { type: DataTypes.STRING(64), allowNull: true }
  }, opts);

  const Project = sequelize.define<ProjectInstance, ProjectCreation>('Project', {
    id: idType,
    ownerId: { type: DataTypes.UUID, allowNull: false },
    name: { type: DataTypes.STRING(200), allowNull: false },
    title: { type: DataTypes.STRING(200), defaultValue: '' },
    description: { type: DataTypes.TEXT, defaultValue: '' },
    tags: jsonField('tags', []),
    thumbnailPath: { type: DataTypes.TEXT, allowNull: true },
    duration: { type: DataTypes.FLOAT, defaultValue: 0 },
    fps: { type: DataTypes.FLOAT, defaultValue: 30 },
    width: { type: DataTypes.INTEGER, defaultValue: 1920 },
    height: { type: DataTypes.INTEGER, defaultValue: 1080 },
    settings: jsonField('settings', {})
  }, opts);

  const Track = sequelize.define<TrackInstance, TrackCreation>('Track', {
    id: idType,
    projectId: { type: DataTypes.UUID, allowNull: false },
    kind: { type: DataTypes.ENUM('video', 'audio', 'image', 'subtitle'), allowNull: false },
    name: { type: DataTypes.STRING(120), allowNull: false },
    position: { type: DataTypes.INTEGER, defaultValue: 0 },
    muted: { type: DataTypes.BOOLEAN, defaultValue: false },
    locked: { type: DataTypes.BOOLEAN, defaultValue: false },
    hidden: { type: DataTypes.BOOLEAN, defaultValue: false }
  }, opts);

  const Clip = sequelize.define<ClipInstance, ClipCreation>('Clip', {
    id: idType,
    trackId: { type: DataTypes.UUID, allowNull: false },
    mediaId: { type: DataTypes.UUID, allowNull: true },
    name: { type: DataTypes.STRING(200), defaultValue: '' },
    timelineStart: { type: DataTypes.FLOAT, defaultValue: 0 },
    trimIn: { type: DataTypes.FLOAT, defaultValue: 0 },
    trimOut: { type: DataTypes.FLOAT, defaultValue: 0 },
    volume: { type: DataTypes.FLOAT, defaultValue: 1 },
    opacity: { type: DataTypes.FLOAT, defaultValue: 1 },
    x: { type: DataTypes.FLOAT, defaultValue: 0 },
    y: { type: DataTypes.FLOAT, defaultValue: 0 },
    scale: { type: DataTypes.FLOAT, defaultValue: 1 },
    text: { type: DataTypes.TEXT, allowNull: true },
    props: jsonField('props', {})
  }, opts);

  const Subtitle = sequelize.define<SubtitleInstance, SubtitleCreation>('Subtitle', {
    id: idType,
    projectId: { type: DataTypes.UUID, allowNull: false },
    trackId: { type: DataTypes.UUID, allowNull: true },
    order: { type: DataTypes.INTEGER, defaultValue: 0 },
    startMs: { type: DataTypes.INTEGER, allowNull: false },
    endMs: { type: DataTypes.INTEGER, allowNull: false },
    text: { type: DataTypes.TEXT, defaultValue: '' }
  }, opts);

  const Export = sequelize.define<ExportInstance, ExportCreation>('Export', {
    id: idType,
    projectId: { type: DataTypes.UUID, allowNull: false },
    ownerId: { type: DataTypes.UUID, allowNull: false },
    preset: { type: DataTypes.STRING(80), allowNull: false },
    format: { type: DataTypes.ENUM('mp4', 'webm', 'm4a', 'mp3'), allowNull: false },
    status: { type: DataTypes.ENUM('queued', 'running', 'done', 'error'), defaultValue: 'queued' },
    progress: { type: DataTypes.FLOAT, defaultValue: 0 },
    outputPath: { type: DataTypes.TEXT, allowNull: true },
    error: { type: DataTypes.TEXT, allowNull: true }
  }, opts);

  const ServiceConfig = sequelize.define<ServiceConfigInstance, ServiceConfigCreation>('ServiceConfig', {
    key: { type: DataTypes.ENUM('whisper', 'tts', 'musicgen'), primaryKey: true },
    url: { type: DataTypes.STRING(500), defaultValue: '' },
    enabled: { type: DataTypes.BOOLEAN, defaultValue: false },
    options: jsonField('options', {})
  }, { ...opts, timestamps: true });

  // Relations
  Project.hasMany(Track, { foreignKey: 'projectId', onDelete: 'CASCADE' });
  Track.belongsTo(Project, { foreignKey: 'projectId' });
  Track.hasMany(Clip, { foreignKey: 'trackId', onDelete: 'CASCADE' });
  Clip.belongsTo(Track, { foreignKey: 'trackId' });
  Media.hasMany(Clip, { foreignKey: 'mediaId' });
  Clip.belongsTo(Media, { foreignKey: 'mediaId' });
  Project.hasMany(Subtitle, { foreignKey: 'projectId', onDelete: 'CASCADE' });
  Subtitle.belongsTo(Project, { foreignKey: 'projectId' });
  Project.hasMany(Export, { foreignKey: 'projectId', onDelete: 'CASCADE' });
  Export.belongsTo(Project, { foreignKey: 'projectId' });
  User.hasMany(Session, { foreignKey: 'userId', onDelete: 'CASCADE' });
  Session.belongsTo(User, { foreignKey: 'userId' });

  return { User, Session, ApiToken, Media, Project, Track, Clip, Subtitle, Export, ServiceConfig };
}

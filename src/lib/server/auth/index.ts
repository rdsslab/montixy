import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { Cookies } from '@sveltejs/kit';
import { getModels } from '../db';
import type { UserInstance } from '../db/models';

export const SESSION_COOKIE = 've_session';
const SESSION_DAYS = 14;

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function newToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}

export async function authenticate(username: string, password: string): Promise<UserInstance | null> {
  const { User } = getModels();
  const user = await User.findOne({ where: { username } });
  if (!user) return null;
  const ok = await bcrypt.compare(password, user.passwordHash);
  return ok ? user : null;
}

export async function createSession(userId: string, cookies: Cookies): Promise<void> {
  const { Session } = getModels();
  const token = newToken(32);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400_000);
  await Session.create({ tokenHash: hashToken(token), userId, expiresAt });
  cookies.set(SESSION_COOKIE, token, {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false',
    expires: expiresAt
  });
}

export async function destroySession(cookies: Cookies): Promise<void> {
  const token = cookies.get(SESSION_COOKIE);
  if (token) {
    const { Session } = getModels();
    await Session.destroy({ where: { tokenHash: hashToken(token) } });
  }
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

export async function getUserFromCookies(cookies: Cookies): Promise<UserInstance | null> {
  const token = cookies.get(SESSION_COOKIE);
  if (!token) return null;
  const { Session, User } = getModels();
  const session = await Session.findOne({ where: { tokenHash: hashToken(token) } });
  if (!session || new Date(session.expiresAt) < new Date()) return null;
  return User.findByPk(session.userId);
}

export async function getUserFromBearer(header: string | null): Promise<UserInstance | null> {
  if (!header?.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  const { ApiToken } = getModels();
  const record = await ApiToken.findOne({ where: { tokenHash: hashToken(token), revokedAt: null } });
  if (!record) return null;
  record.lastUsedAt = new Date();
  await record.save();
  const { User } = getModels();
  return User.findByPk(record.createdBy);
}

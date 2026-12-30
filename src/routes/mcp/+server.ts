import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { config } from '$lib/server/config';
import { hashToken } from '$lib/server/auth';
import { handleMcpRequest } from '$lib/server/mcp/server';

async function resolveActor(request: Request, cookies: import('@sveltejs/kit').Cookies) {
  const auth = request.headers.get('authorization');
  const bearer = auth?.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  if (bearer) {
    if (config.mcpToken && bearer === config.mcpToken) {
      const { User } = getModels();
      const admin = await User.findOne({ where: { role: 'superadmin' } });
      if (admin) return { userId: admin.id, username: admin.username };
    }
    const { ApiToken, User } = getModels();
    const rec = await ApiToken.findOne({ where: { tokenHash: hashToken(bearer), revokedAt: null } });
    if (rec) {
      rec.lastUsedAt = new Date();
      await rec.save();
      const user = await User.findByPk(rec.createdBy);
      if (user) return { userId: user.id, username: user.username };
    }
    return null;
  }
  // Sesión de navegador (para pruebas desde el mismo navegador)
  const cookieToken = cookies.get('ve_session');
  if (cookieToken) {
    const { Session, User } = getModels();
    const s = await Session.findOne({ where: { tokenHash: hashToken(cookieToken) } });
    if (s && new Date(s.expiresAt) > new Date()) {
      const user = await User.findByPk(s.userId);
      if (user) return { userId: user.id, username: user.username };
    }
  }
  return null;
}

const handler: RequestHandler = async (event) => {
  const actor = await resolveActor(event.request, event.cookies);
  if (!actor) return json({ error: 'Token de acceso requerido (Authorization: Bearer ...)' }, { status: 401 });
  return handleMcpRequest(event.request, actor);
};

export const POST = handler;
export const GET = handler;
export const DELETE = handler;

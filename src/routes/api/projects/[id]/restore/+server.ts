import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { recalcProjectDuration } from '$lib/server/projectDuration';

interface SnapTrack { id: string; kind: string; name: string; position?: number; muted?: boolean; hidden?: boolean; locked?: boolean }
interface SnapClip { id?: string; trackId: string; mediaId: string | null; name: string; timelineStart: number; trimIn: number; trimOut: number; volume?: number; opacity?: number }
interface SnapSub { id?: string; trackId: string; order?: number; startMs: number; endMs: number; text: string }

/** Restaura el contenido editable del proyecto (pistas, clips, subtítulos) desde un snapshot.
 *  Se usa para undo/redo: borra el estado actual y lo recrea a partir del snapshot, remapeando
 *  los trackId (los ids nuevos cambian; el cliente recarga después con load()). */
export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Track, Clip, Subtitle } = getModels();
  const project = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!project) return json({ error: 'Proyecto no encontrado' }, { status: 404 });

  const body = await event.request.json().catch(() => ({})) as { tracks?: SnapTrack[]; clips?: SnapClip[]; subtitles?: SnapSub[] };
  const tracks = Array.isArray(body.tracks) ? body.tracks : [];
  const clips = Array.isArray(body.clips) ? body.clips : [];
  const subtitles = Array.isArray(body.subtitles) ? body.subtitles : [];

  // Borrar el estado actual (orden: subtítulos → clips → pistas)
  const curTracks = await Track.findAll({ where: { projectId: project.id }, attributes: ['id'] });
  const curTrackIds = curTracks.map((t) => t.id);
  await Subtitle.destroy({ where: { projectId: project.id } });
  if (curTrackIds.length) await Clip.destroy({ where: { trackId: curTrackIds } });
  await Track.destroy({ where: { projectId: project.id } });

  // Recrear pistas y mapear id viejo → id nuevo
  const trackMap = new Map<string, string>();
  for (const t of tracks) {
    const nt = await Track.create({
      projectId: project.id,
      kind: (['video', 'audio', 'image', 'subtitle'].includes(t.kind) ? t.kind : 'video') as 'video' | 'audio' | 'image' | 'subtitle',
      name: t.name || 'Pista',
      position: Number(t.position) || 0,
      muted: Boolean(t.muted),
      hidden: Boolean(t.hidden),
      locked: Boolean(t.locked)
    });
    if (t.id) trackMap.set(t.id, nt.id);
  }

  // Recrear clips remapeando trackId
  for (const c of clips) {
    const ntId = trackMap.get(c.trackId);
    if (!ntId) continue; // la pista ya no existe en el snapshot
    await Clip.create({
      trackId: ntId, mediaId: c.mediaId, name: c.name || '',
      timelineStart: Math.max(0, Number(c.timelineStart) || 0),
      trimIn: Math.max(0, Number(c.trimIn) || 0),
      trimOut: Math.max(0, Number(c.trimOut) || 0),
      volume: c.volume ?? 1, opacity: c.opacity ?? 1
    });
  }

  // Recrear subtítulos remapeando trackId (a la pista de subtítulos del snapshot)
  for (const s of subtitles) {
    let ntId = trackMap.get(s.trackId);
    if (!ntId) {
      const sub = await Track.findOne({ where: { projectId: project.id, kind: 'subtitle' } });
      ntId = sub?.id;
    }
    if (!ntId) continue;
    await Subtitle.create({
      projectId: project.id, trackId: ntId, order: Number(s.order) || 0,
      startMs: Math.max(0, Number(s.startMs) || 0), endMs: Math.max(0, Number(s.endMs) || 0), text: s.text || ''
    });
  }

  // Recalcula la duración del proyecto al tope de los clips restaurados
  await recalcProjectDuration(project.id);

  return json({ ok: true });
};
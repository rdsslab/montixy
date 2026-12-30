import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { parseSrt, toSrt, type SubtitleCue } from '$lib/srt';

export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Subtitle } = getModels();
  const p = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!p) return json({ error: 'Proyecto no encontrado' }, { status: 404 });
  const rows = await Subtitle.findAll({ where: { projectId: p.id }, order: [['startMs', 'ASC']] });
  return json({ subtitles: rows, srt: toSrt(rows.map((r) => ({ startMs: r.startMs, endMs: r.endMs, text: r.text }))) });
};

export const PUT: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Subtitle, Track } = getModels();
  const p = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!p) return json({ error: 'Proyecto no encontrado' }, { status: 404 });
  const body = await event.request.json().catch(() => ({}));
  let cues: SubtitleCue[] = [];
  if (typeof body.srt === 'string') cues = parseSrt(body.srt);
  else if (Array.isArray(body.subtitles)) {
    cues = body.subtitles.map((s: Record<string, unknown>) => ({
      startMs: Math.max(0, Math.round(Number(s.startMs) || 0)),
      endMs: Math.max(0, Math.round(Number(s.endMs) || 0)),
      text: String(s.text ?? '')
    })).filter((c: SubtitleCue) => c.endMs > c.startMs);
  }
  let subTrack = await Track.findOne({ where: { projectId: p.id, kind: 'subtitle' } });
  if (!subTrack) subTrack = await Track.create({ projectId: p.id, kind: 'subtitle', name: 'Subtítulos', position: 0 });
  await Subtitle.destroy({ where: { projectId: p.id } });
  const rows = cues.length ? await Subtitle.bulkCreate(cues.map((c, i) => ({
    projectId: p.id, trackId: subTrack!.id, order: i, startMs: c.startMs, endMs: c.endMs, text: c.text
  }))) : [];
  return json({ subtitles: rows, srt: toSrt(cues) });
};

import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getModels } from '$lib/server/db';
import { requireApiUser } from '$lib/server/auth/guard';
import { getServices } from '$lib/server/services';
import { generateTtsFromSubtitles } from '$lib/server/services/clients';
import { createTtsJob, getTtsJob } from '$lib/server/services/ttsJobs';

/** Inicia (POST) la generación de un audio único a partir de los subtítulos del proyecto y
 *  devuelve el jobId. El trabajo progresa en segundo plano; se sondea con GET ?jobId=. */
export const POST: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project, Subtitle } = getModels();
  const project = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!project) return json({ error: 'Proyecto no encontrado' }, { status: 404 });

  const services = await getServices();
  if (!services.tts.enabled) return json({ error: 'El servicio TTS está desactivado: configúralo en Ajustes' }, { status: 400 });

  const subs = await Subtitle.findAll({ where: { projectId: project.id }, order: [['startMs', 'ASC']] });
  if (!subs.length) return json({ error: 'El proyecto no tiene subtítulos' }, { status: 400 });

  const body = await event.request.json().catch(() => ({})) as { voice?: string; language?: string; speed?: number };
  const opts = {
    voice: body.voice ? String(body.voice) : undefined,
    language: body.language ? String(body.language) : undefined,
    speed: body.speed ? Number(body.speed) : undefined
  };
  const cues = subs.map((s) => ({ startMs: s.startMs, endMs: s.endMs, text: s.text }));

  const job = createTtsJob(user.id, project.id, cues.length);
  void (async () => {
    try {
      const result = await generateTtsFromSubtitles(cues, opts, (done, total) => {
        job.done = done;
        job.total = total;
      });
      job.status = 'done';
      job.result = result;
    } catch (err) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : String(err);
    }
  })();

  return json({ jobId: job.id, total: job.total }, { status: 202 });
};

/** Sondea el estado/progreso de un trabajo de generación. */
export const GET: RequestHandler = async (event) => {
  const user = await requireApiUser(event);
  const { Project } = getModels();
  const project = await Project.findOne({ where: { id: event.params.id, ownerId: user.id } });
  if (!project) return json({ error: 'Proyecto no encontrado' }, { status: 404 });

  const jobId = event.url.searchParams.get('jobId') || '';
  const job = getTtsJob(jobId);
  if (!job || job.projectId !== project.id || job.ownerId !== user.id) {
    return json({ error: 'Trabajo no encontrado' }, { status: 404 });
  }
  return json({ status: job.status, total: job.total, done: job.done, result: job.result || null, error: job.error || null });
};
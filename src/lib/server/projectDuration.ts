import { getModels } from './db';

/**
 * Recalcula y persiste la duración del proyecto como el tope (mayor fin) de todos
 * sus clips. Se llama tras crear/mover/borrar/dividir clips para que `project.duration`
 * no quede obsoleto (p. ej. al borrar el clip más largo la duración debe encogerse).
 * Devuelve la duración recalculada (0 si el proyecto no tiene clips).
 */
export async function recalcProjectDuration(projectId: string): Promise<number> {
  const { Clip, Track, Project } = getModels();
  const tracks = await Track.findAll({ where: { projectId }, attributes: ['id'] });
  const trackIds = tracks.map((t) => t.id);
  const clips = trackIds.length
    ? await Clip.findAll({ where: { trackId: trackIds }, attributes: ['timelineStart', 'trimIn', 'trimOut'] })
    : [];
  const end = clips.reduce((max, c) => Math.max(max, c.timelineStart + (c.trimOut - c.trimIn)), 0);
  const duration = Math.max(0, end);
  await Project.update({ duration }, { where: { id: projectId } });
  return duration;
}
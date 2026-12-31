import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { getModels } from '../db';
import { config } from '../config';
import { parseSrt, toSrt } from '$lib/srt';
import { EXPORT_PRESETS, extractThumbnail, probeMedia } from '../ffmpeg';
import { enqueueExport } from '../exportQueue';
import { recalcProjectDuration } from '../projectDuration';
import { getServices } from '../services';
import { generateMusic, generateTts, transcribeWithWhisper, generateTtsFromSubtitlesMedia } from '../services/clients';
import { uploadMediaFromPath, uploadMediaFromUrl, uploadMediaFromBase64 } from '../mediaStore';
import { APP_VERSION } from '$lib/version';

export type McpActor = { userId: string; username: string };

function ok(data: unknown) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }] };
}
function fail(err: unknown) {
  return { content: [{ type: 'text' as const, text: `Error: ${err instanceof Error ? err.message : String(err)}` }], isError: true };
}

async function projectForActor(projectId: string, actor: McpActor) {
  const { Project } = getModels();
  const p = await Project.findByPk(projectId);
  if (!p || p.ownerId !== actor.userId) throw new Error('Proyecto no encontrado');
  return p;
}

export async function createMcpServer(actor: McpActor) {
  const server = new McpServer({ name: 'montixy-mcp', version: APP_VERSION });

  // --- Proyectos ---
  server.registerTool('list_projects', {
    description: 'Lista todos los proyectos del usuario autenticado. No requiere parámetros. Devuelve un array de objetos { id, name, title, description, duration, thumbnailPath, updatedAt, tracks (count), subtitles (count) }. Úsala primero para descubrir los projectId disponibles.',
    inputSchema: {}
  }, async () => {
    try {
      const { Project, Track, Subtitle } = getModels();
      const rows = await Project.findAll({ where: { ownerId: actor.userId }, order: [['updatedAt', 'DESC']] });
      const items = await Promise.all(rows.map(async (p) => ({
        id: p.id, name: p.name, title: p.title, description: p.description, duration: p.duration,
        thumbnailPath: p.thumbnailPath, updatedAt: p.updatedAt,
        tracks: await Track.count({ where: { projectId: p.id } }),
        subtitles: await Subtitle.count({ where: { projectId: p.id } })
      })));
      return ok(items);
    } catch (e) { return fail(e); }
  });

  server.registerTool('get_project', {
    description: 'Obtiene el proyecto completo con sus pistas, clips, subtítulos y exportaciones. Requiere projectId (UUID). Devuelve { project, tracks, clips, subtitles, exports }. Úsala para obtener el detalle completo de un proyecto antes de editarlo.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto a consultar') }
  }, async ({ projectId }) => {
    try {
      const { Project, Track, Clip, Subtitle, Export } = getModels();
      const p = await projectForActor(projectId, actor);
      const tracks = await Track.findAll({ where: { projectId: p.id }, order: [['position', 'ASC']] });
      const trackIds = tracks.map((t) => t.id);
      const clips = trackIds.length ? await Clip.findAll({ where: { trackId: trackIds } }) : [];
      const subtitles = await Subtitle.findAll({ where: { projectId: p.id }, order: [['startMs', 'ASC']] });
      const exports = await Export.findAll({ where: { projectId: p.id }, order: [['createdAt', 'DESC']] });
      return ok({ project: p, tracks, clips, subtitles, exports });
    } catch (e) { return fail(e); }
  });

  server.registerTool('create_project', {
    description: 'Crea un nuevo proyecto de video. Requiere name (string). Opcionalmente title, description, width (default 1920), height (default 1080), fps (default 30). Crea automáticamente las pistas base V1 (video), A1 (audio) y Subtítulos. Devuelve el objeto del proyecto creado (incluye id).',
    inputSchema: {
      name: z.string().min(1).describe('Nombre interno del proyecto (obligatorio)'),
      title: z.string().optional().describe('Título visible (por defecto igual a name)'),
      description: z.string().optional().describe('Descripción del proyecto'),
      width: z.number().int().positive().optional().describe('Ancho en píxeles (por defecto 1920)'),
      height: z.number().int().positive().optional().describe('Alto en píxeles (por defecto 1080)'),
      fps: z.number().positive().optional().describe('Fotogramas por segundo (por defecto 30)')
    }
  }, async (args) => {
    try {
      const { Project, Track } = getModels();
      const p = await Project.create({
        ownerId: actor.userId, name: args.name, title: args.title ?? args.name, description: args.description ?? '',
        width: args.width ?? 1920, height: args.height ?? 1080, fps: args.fps ?? 30
      });
      await Track.bulkCreate([
        { projectId: p.id, kind: 'video', name: 'V1', position: 0 },
        { projectId: p.id, kind: 'audio', name: 'A1', position: 0 },
        { projectId: p.id, kind: 'subtitle', name: 'Subtítulos', position: 0 }
      ]);
      return ok(p);
    } catch (e) { return fail(e); }
  });

  server.registerTool('update_project_metadata', {
    description: 'Actualiza metadatos estilo YouTube Studio de un proyecto: name, title, description, tags (array de strings) o thumbnailPath. Requiere projectId (UUID). Todos los demás campos son opcionales; envía solo los que quieras cambiar. Devuelve el proyecto actualizado.',
    inputSchema: {
      projectId: z.string().uuid().describe('UUID del proyecto a modificar'),
      name: z.string().optional().describe('Nombre interno del proyecto'),
      title: z.string().optional().describe('Título visible'),
      description: z.string().optional().describe('Descripción del proyecto'),
      tags: z.array(z.string()).optional().describe('Etiquetas del proyecto (array de strings)'),
      thumbnailPath: z.string().nullable().optional().describe('Ruta relativa de la miniatura (p. ej. thumbs/xxx.jpg) o null para quitarla')
    }
  }, async ({ projectId, ...fields }) => {
    try {
      const p = await projectForActor(projectId, actor);
      await p.update(fields);
      return ok(p);
    } catch (e) { return fail(e); }
  });

  server.registerTool('delete_project', {
    description: 'Elimina un proyecto y todo su contenido (pistas, clips, subtítulos y exportaciones) de forma permanente e irreversible. Requiere projectId (UUID). Devuelve { deleted: projectId }.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto a eliminar') }
  }, async ({ projectId }) => {
    try {
      await projectForActor(projectId, actor);
      const { Project } = getModels();
      await Project.destroy({ where: { id: projectId, ownerId: actor.userId } });
      return ok({ deleted: projectId });
    } catch (e) { return fail(e); }
  });

  // --- Medios ---
  server.registerTool('list_media', {
    description: 'Lista todos los archivos de medios subidos por el usuario. No requiere parámetros. Devuelve un array de objetos Media (id, originalName, kind, duration, url, proxyStatus, ...). Úsala para descubrir mediaId antes de añadir clips.',
    inputSchema: {}
  }, async () => {
    try {
      const { Media } = getModels();
      return ok(await Media.findAll({ where: { ownerId: actor.userId }, order: [['createdAt', 'DESC']] }));
    } catch (e) { return fail(e); }
  });

  server.registerTool('probe_media', {
    description: 'Obtiene metadatos técnicos (duración, resolución, códecs) de un archivo de medios. Requiere mediaId (UUID). Devuelve el objeto Media más un campo probe con los datos de sonda.',
    inputSchema: { mediaId: z.string().uuid().describe('UUID del medio a sondear') }
  }, async ({ mediaId }) => {
    try {
      const { Media } = getModels();
      const m = await Media.findOne({ where: { id: mediaId, ownerId: actor.userId } });
      if (!m) throw new Error('Medio no encontrado');
      return ok({ ...m.toJSON(), probe: await probeMedia(m.storagePath) });
    } catch (e) { return fail(e); }
  });

  server.registerTool('generate_thumbnail', {
    description: 'Genera una miniatura desde un video en un instante concreto. Requiere projectId y mediaId (ambos UUID). Opcionalmente atSeconds (default 0). Solo el propietario del proyecto puede llamar. Devuelve la miniatura creada { thumbnailPath, url }.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto propietario'), mediaId: z.string().uuid().describe('UUID del video'), atSeconds: z.number().min(0).default(0).describe('Segundo de la línea de tiempo en el que extraer el frame') }
  }, async ({ projectId, mediaId, atSeconds }) => {
    try {
      await projectForActor(projectId, actor);
      const { Media, Project } = getModels();
      const m = await Media.findOne({ where: { id: mediaId, ownerId: actor.userId } });
      if (!m) throw new Error('Medio no encontrado');
      const filename = `${crypto.randomUUID()}.jpg`;
      const out = path.join(config.thumbsDir, filename);
      await extractThumbnail(m.storagePath, out, atSeconds);
      const thumbPath = path.join('thumbs', filename);
      const p = await Project.findByPk(projectId);
      await p!.update({ thumbnailPath: thumbPath });
      return ok({ thumbnailPath: thumbPath, url: `/media/${thumbPath}` });
    } catch (e) { return fail(e); }
  });

  server.registerTool('upload_media', {
    description: 'Sube un archivo de medios al servidor para usarlo en el editor (p. ej. luego en add_clip). Indica UNA sola fuente, por esta prioridad: path (ruta local del archivo en el filesystem donde corre el servidor —útil cuando el agente y el servidor comparten disco—), url (http/https de la que descargarlo) o base64 (contenido inline, requiere filename). El archivo se guarda como medio: se sondea duración/resolución, se genera miniatura en video/imagen grande y se encola proxy si procede. Si ya existe un medio con el mismo contenido (mismo SHA-256), NO se duplica y se devuelve { duplicate }. Devuelve { media } con el medio creado (incluye id) o { duplicate }. Opcional: filename (nombre visible) y mimeType.',
    inputSchema: {
      path: z.string().min(1).optional().describe('Ruta local del archivo en el filesystem del servidor (debe ser accesible desde donde corre Montixy)'),
      url: z.string().url().optional().describe('URL http/https de la que descargar el archivo'),
      base64: z.string().min(1).optional().describe('Contenido del archivo en base64 (admite data URL). Para archivos pequeños o cuando el agente ya tiene el contenido'),
      filename: z.string().optional().describe('Nombre visible del archivo (obligatorio con base64; opcional con path/url)'),
      mimeType: z.string().optional().describe('Tipo MIME (opcional; se deduce de la extensión/URL/cabecera si se omite)')
    }
  }, async ({ path: sourcePath, url, base64, filename, mimeType }) => {
    try {
      const provided = [sourcePath, url, base64].filter((v) => v !== undefined && v !== '').length;
      if (provided !== 1) throw new Error('Indica una única fuente: path, url o base64');
      let result;
      if (sourcePath) result = await uploadMediaFromPath(actor.userId, sourcePath, filename, mimeType);
      else if (url) result = await uploadMediaFromUrl(actor.userId, url, filename, mimeType);
      else result = await uploadMediaFromBase64(actor.userId, base64 as string, filename || '', mimeType);
      if (result.duplicate) return ok({ duplicate: result.duplicate, message: `Ya existe un medio con el mismo contenido: ${result.duplicate}. No se duplicó.` });
      return ok({ media: result.media });
    } catch (e) { return fail(e); }
  });

  // --- Subtítulos ---
  server.registerTool('import_srt', {
    description: 'Importa subtítulos en un proyecto y REEMPLAZA todos los subtítulos actuales (destructivo). Requiere projectId (UUID). Debes pasar el contenido por una sola vía: srtContent (texto SRT) o mediaId (UUID de un archivo SRT ya subido con list_media). Devuelve { count, subtitles } con los cues creados y sus ids.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto'), srtContent: z.string().optional().describe('Texto SRT completo (con cabecera y timestamps). Prioritario sobre mediaId'), mediaId: z.string().uuid().optional().describe('UUID de un medio tipo subtitle ya subido (alternativa a srtContent)') }
  }, async ({ projectId, srtContent, mediaId }) => {
    try {
      await projectForActor(projectId, actor);
      let content = srtContent || '';
      if (!content && mediaId) {
        const { Media } = getModels();
        const m = await Media.findOne({ where: { id: mediaId, ownerId: actor.userId } });
        if (!m) throw new Error('Archivo SRT no encontrado');
        content = fs.readFileSync(m.storagePath, 'utf8');
      }
      const cues = parseSrt(content);
      const { Subtitle, Track } = getModels();
      let subTrack = await Track.findOne({ where: { projectId, kind: 'subtitle' } });
      if (!subTrack) subTrack = await Track.create({ projectId, kind: 'subtitle', name: 'Subtítulos', position: 0 });
      await Subtitle.destroy({ where: { projectId } });
      const created = await Subtitle.bulkCreate(cues.map((c, i) => ({
        projectId, trackId: subTrack!.id, order: i, startMs: c.startMs, endMs: c.endMs, text: c.text
      })));
      return ok({ count: created.length, subtitles: created });
    } catch (e) { return fail(e); }
  });

  server.registerTool('export_srt', {
    description: 'Exporta los subtítulos del proyecto como texto SRT (no BORRA nada, solo lee). Requiere projectId (UUID). Devuelve { srt } con el contenido completo listo para guardar en un archivo .srt.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto') }
  }, async ({ projectId }) => {
    try {
      await projectForActor(projectId, actor);
      const { Subtitle } = getModels();
      const rows = await Subtitle.findAll({ where: { projectId }, order: [['startMs', 'ASC']] });
      return ok({ srt: toSrt(rows.map((s) => ({ startMs: s.startMs, endMs: s.endMs, text: s.text }))) });
    } catch (e) { return fail(e); }
  });

  server.registerTool('list_subtitles', {
    description: 'Lista los subtítulos de un proyecto con tiempos en milisegundos. Requiere projectId (UUID). Devuelve un array ordenado por startMs ascendente.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto') }
  }, async ({ projectId }) => {
    try {
      await projectForActor(projectId, actor);
      const { Subtitle } = getModels();
      return ok(await Subtitle.findAll({ where: { projectId }, order: [['startMs', 'ASC']] }));
    } catch (e) { return fail(e); }
  });

  server.registerTool('update_subtitle', {
    description: 'Edita inicio, fin o texto de un subtítulo existente (los tiempos son en milisegundos). Requiere subtitleId (UUID). Envía solo los campos a cambiar. Validación: tras el cambio startMs debe seguir siendo menor que endMs. Devuelve el subtítulo actualizado.',
    inputSchema: { subtitleId: z.string().uuid().describe('UUID del subtítulo (obtenido con list_subtitles o import_srt)'), startMs: z.number().int().min(0).optional().describe('Nuevo inicio en ms'), endMs: z.number().int().min(0).optional().describe('Nuevo fin en ms'), text: z.string().optional().describe('Nuevo texto del subtítulo') }
  }, async ({ subtitleId, ...fields }) => {
    try {
      const { Subtitle } = getModels();
      const s = await Subtitle.findByPk(subtitleId);
      if (!s) throw new Error('Subtítulo no encontrado');
      await projectForActor(s.projectId, actor);
      if ((fields.startMs ?? s.startMs) >= (fields.endMs ?? s.endMs)) throw new Error('startMs debe ser menor que endMs');
      await s.update(fields);
      return ok(s);
    } catch (e) { return fail(e); }
  });

  server.registerTool('add_subtitle', {
    description: 'Añade un subtítulo suelto a un proyecto (los tiempos son en milisegundos). Requiere projectId (UUID), startMs (>= 0), endMs (> startMs) y text. Se anexa al final. Devuelve el subtítulo creado con su id.',
    inputSchema: {
      projectId: z.string().uuid().describe('UUID del proyecto'),
      startMs: z.number().int().min(0).describe('Inicio del subtítulo en ms'),
      endMs: z.number().int().min(0).describe('Fin del subtítulo en ms (debe ser > startMs)'),
      text: z.string().describe('Texto del subtítulo')
    }
  }, async ({ projectId, startMs, endMs, text }) => {
    try {
      await projectForActor(projectId, actor);
      if (endMs <= startMs) throw new Error('endMs debe ser mayor que startMs');
      const { Subtitle, Track } = getModels();
      let subTrack = await Track.findOne({ where: { projectId, kind: 'subtitle' } });
      if (!subTrack) subTrack = await Track.create({ projectId, kind: 'subtitle', name: 'Subtítulos', position: 0 });
      const count = await Subtitle.count({ where: { projectId } });
      const s = await Subtitle.create({ projectId, trackId: subTrack!.id, order: count, startMs, endMs, text });
      return ok(s);
    } catch (e) { return fail(e); }
  });

  server.registerTool('delete_subtitle', {
    description: 'Elimina un subtítulo de forma permanente. Requiere subtitleId (UUID). Devuelve { deleted: subtitleId }.',
    inputSchema: { subtitleId: z.string().uuid().describe('UUID del subtítulo a eliminar') }
  }, async ({ subtitleId }) => {
    try {
      const { Subtitle } = getModels();
      const s = await Subtitle.findByPk(subtitleId);
      if (!s) throw new Error('Subtítulo no encontrado');
      await projectForActor(s.projectId, actor);
      await s.destroy();
      return ok({ deleted: subtitleId });
    } catch (e) { return fail(e); }
  });

  // --- Pistas y clips ---
  server.registerTool('add_track', {
    description: 'Añade una pista a un proyecto. Requiere projectId (UUID) y kind (uno de: video, audio, image, subtitle). Opcionalmente name; por defecto se genera con el tipo + número correlativo (p. ej. V2, A3). La pista se crea con position = cantidad de pistas existentes de ese tipo. Devuelve la pista creada con su id.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto'), kind: z.enum(['video', 'audio', 'image', 'subtitle']).describe('Tipo de pista: video (imagen+audio), audio (solo sonido), image (imagen fija) o subtitle (subtítulos)'), name: z.string().optional().describe('Nombre visible de la pista (p. ej. "Voz en off")') }
  }, async ({ projectId, kind, name }) => {
    try {
      await projectForActor(projectId, actor);
      const { Track } = getModels();
      const existing = await Track.count({ where: { projectId, kind } });
      const t = await Track.create({ projectId, kind, name: name || `${kind[0].toUpperCase()}${existing + 1}`, position: existing });
      return ok(t);
    } catch (e) { return fail(e); }
  });

  server.registerTool('update_track', {
    description: 'Actualiza una pista: name, kind (video/audio/image/subtitle), muted (silenciar), hidden (ocultar), locked o position. Requiere trackId (UUID). Envía solo los campos a cambiar. Devuelve la pista actualizada.',
    inputSchema: {
      trackId: z.string().uuid().describe('UUID de la pista a modificar'),
      name: z.string().optional().describe('Nuevo nombre de la pista'),
      kind: z.enum(['video', 'audio', 'image', 'subtitle']).optional().describe('Nuevo tipo de pista'),
      muted: z.boolean().optional().describe('Silenciar la pista (afecta al audio)'),
      hidden: z.boolean().optional().describe('Ocultar la pista (afecta a video/imagen)'),
      locked: z.boolean().optional().describe('Bloquear la edición de la pista'),
      position: z.number().int().optional().describe('Posición/orden de la pista')
    }
  }, async ({ trackId, ...fields }) => {
    try {
      const { Track } = getModels();
      const t = await Track.findByPk(trackId);
      if (!t) throw new Error('Pista no encontrada');
      await projectForActor(t.projectId, actor);
      await t.update(fields);
      return ok(t);
    } catch (e) { return fail(e); }
  });

  server.registerTool('delete_track', {
    description: 'Elimina una pista y todos sus clips de forma permanente. Requiere trackId (UUID). Recalcula la duración del proyecto. Devuelve { deleted: trackId }.',
    inputSchema: { trackId: z.string().uuid().describe('UUID de la pista a eliminar') }
  }, async ({ trackId }) => {
    try {
      const { Track } = getModels();
      const t = await Track.findByPk(trackId);
      if (!t) throw new Error('Pista no encontrada');
      await projectForActor(t.projectId, actor);
      const projectId = t.projectId;
      await t.destroy();
      await recalcProjectDuration(projectId);
      return ok({ deleted: trackId });
    } catch (e) { return fail(e); }
  });

  server.registerTool('add_clip', {
    description: 'Añade un clip (medio ya subido) a una pista en una posición de la línea de tiempo, en segundos. Requiere trackId (UUID de la pista, debe ser del mismo proyecto) y mediaId (UUID del medio). El clip ocupa desde timelineStart hasta timelineStart + (trimOut - trimIn). Si trimOut <= trimIn, se usa la duración del medio. Actualiza la duración del proyecto si el clip termina después. Devuelve el clip creado con su id.',
    inputSchema: {
      trackId: z.string().uuid().describe('UUID de la pista destino'),
      mediaId: z.string().uuid().describe('UUID del medio (video/audio/imagen) ya subido; ver list_media'),
      timelineStart: z.number().min(0).default(0).describe('Segundo de la línea de tiempo donde inicia el clip (default 0)'),
      trimIn: z.number().min(0).default(0).describe('Segundo del medio donde inicia el clip (default 0)'),
      trimOut: z.number().positive().describe('Segundo del medio donde termina el clip (debe ser > trimIn)')
    }
  }, async ({ trackId, mediaId, timelineStart, trimIn, trimOut }) => {
    try {
      const { Track, Clip, Media, Project } = getModels();
      const track = await Track.findByPk(trackId);
      if (!track) throw new Error('Pista no encontrada');
      const project = await projectForActor(track.projectId, actor);
      const media = await Media.findOne({ where: { id: mediaId, ownerId: actor.userId } });
      if (!media) throw new Error('Medio no encontrado');
      const clip = await Clip.create({
        trackId, mediaId, name: media.originalName, timelineStart, trimIn,
        trimOut: trimOut > trimIn ? trimOut : trimIn + (media.duration || 5)
      });
      await recalcProjectDuration(project.id);
      return ok(clip);
    } catch (e) { return fail(e); }
  });

  server.registerTool('split_clip', {
    description: 'Divide un clip en dos en un instante dado de la línea de tiempo. Requiere clipId (UUID) y atSeconds (>= 0). El punto debe estar ESTRICTAMENTE dentro del clip (entre timelineStart y timelineStart + duración); si no, error. Crea el clip derecho nuevo y recorta el izquierdo. Devuelve { left, right } con ambos clips.',
    inputSchema: { clipId: z.string().uuid().describe('UUID del clip a dividir'), atSeconds: z.number().min(0).describe('Segundo de la línea de tiempo donde cortar (debe caer dentro del clip)') }
  }, async ({ clipId, atSeconds }) => {
    try {
      const { Clip, Track } = getModels();
      const clip = await Clip.findByPk(clipId);
      if (!clip) throw new Error('Clip no encontrado');
      const track = await Track.findByPk(clip.trackId);
      const project = await projectForActor(track!.projectId, actor);
      const offset = atSeconds - clip.timelineStart;
      if (offset <= 0 || offset >= (clip.trimOut - clip.trimIn)) throw new Error('El punto de corte está fuera del clip');
      const splitTrim = clip.trimIn + offset;
      const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = clip.toJSON();
      const right = await Clip.create({ ...rest, timelineStart: atSeconds, trimIn: splitTrim });
      await clip.update({ trimOut: splitTrim });
      await recalcProjectDuration(project.id);
      return ok({ left: clip, right });
    } catch (e) { return fail(e); }
  });

  server.registerTool('delete_clip', {
    description: 'Elimina un clip de la línea de tiempo (destructivo, no reversible). Requiere clipId (UUID). El clip debe pertenecer a un proyecto del usuario. Devuelve { deleted: clipId }.',
    inputSchema: { clipId: z.string().uuid().describe('UUID del clip a eliminar') }
  }, async ({ clipId }) => {
    try {
      const { Clip, Track } = getModels();
      const clip = await Clip.findByPk(clipId);
      if (!clip) throw new Error('Clip no encontrado');
      const track = await Track.findByPk(clip.trackId);
      const project = await projectForActor(track!.projectId, actor);
      await clip.destroy();
      await recalcProjectDuration(project.id);
      return ok({ deleted: clipId });
    } catch (e) { return fail(e); }
  });

  server.registerTool('update_clip', {
    description: 'Actualiza un clip: moverlo (timelineStart, segundos en la línea de tiempo), recortarlo (trimIn/trimOut, segundos del medio), cambiar su volumen (0–4), opacidad (0–1), pista destino (trackId) o nombre. Requiere clipId (UUID). Envía solo los campos a cambiar. Recalcula la duración del proyecto. Devuelve el clip actualizado.',
    inputSchema: {
      clipId: z.string().uuid().describe('UUID del clip a modificar'),
      trackId: z.string().uuid().optional().describe('UUID de la pista destino (mover el clip a otra pista)'),
      name: z.string().optional().describe('Nuevo nombre del clip'),
      timelineStart: z.number().min(0).optional().describe('Nuevo inicio del clip en la línea de tiempo (segundos)'),
      trimIn: z.number().min(0).optional().describe('Nuevo inicio del recorte dentro del medio (segundos)'),
      trimOut: z.number().positive().optional().describe('Nuevo fin del recorte dentro del medio (segundos, > trimIn)'),
      volume: z.number().min(0).max(4).optional().describe('Volumen del clip (1 = normal)'),
      opacity: z.number().min(0).max(1).optional().describe('Opacidad del clip (1 = completamente visible)')
    }
  }, async ({ clipId, ...fields }) => {
    try {
      const { Clip, Track } = getModels();
      const clip = await Clip.findByPk(clipId);
      if (!clip) throw new Error('Clip no encontrado');
      const track = await Track.findByPk(clip.trackId);
      const project = await projectForActor(track!.projectId, actor);
      if ('timelineStart' in fields) fields.timelineStart = Math.max(0, Number(fields.timelineStart));
      await clip.update(fields);
      await recalcProjectDuration(project.id);
      return ok(clip);
    } catch (e) { return fail(e); }
  });

  // --- Exportación ---
  server.registerTool('list_export_presets', {
    description: 'Lista los presets de exportación disponibles (MP4 H.264/AAC para YouTube, WebM, audio M4A/MP3). No requiere parámetros. Cada preset incluye id, label, description y format; el id se usa en export_project.',
    inputSchema: {}
  }, async () => ok(EXPORT_PRESETS));

  server.registerTool('export_project', {
    description: 'Encola una exportación asíncrona del proyecto (FFmpeg) con el preset indicado. Requiere projectId (UUID). El preset por defecto es yt-1080p (1080p H.264+AAC para YouTube); valida contra list_export_presets. El trabajo se procesa en cola (1 pesado a la vez) y el estado se consulta con get_export_status. Devuelve el Export creado con su id.',
    inputSchema: { projectId: z.string().uuid().describe('UUID del proyecto a exportar'), preset: z.string().default('yt-1080p').describe('Id del preset de exportación (ver list_export_presets)') }
  }, async ({ projectId, preset }) => {
    try {
      await projectForActor(projectId, actor);
      if (!EXPORT_PRESETS.find((p) => p.id === preset)) throw new Error('Preset no válido');
      const { Export } = getModels();
      const format = EXPORT_PRESETS.find((p) => p.id === preset)!.format;
      const exp = await Export.create({ projectId, ownerId: actor.userId, preset, format });
      enqueueExport(exp.id);
      return ok(exp);
    } catch (e) { return fail(e); }
  });

  server.registerTool('get_export_status', {
    description: 'Consulta el estado y progreso de una exportación encolada (polling cada ~1.5 s recomendado). Requiere exportId (UUID). Cuando status === "done", incluye downloadUrl (ruta /api/exports/{id}/download) para descargar el archivo. Si status === "error", incluye el mensaje en error. Devuelve el Export con sus campos.',
    inputSchema: { exportId: z.string().uuid().describe('UUID de la exportación (obtenido con export_project)') }
  }, async ({ exportId }) => {
    try {
      const { Export } = getModels();
      const exp = await Export.findByPk(exportId);
      if (!exp || exp.ownerId !== actor.userId) throw new Error('Exportación no encontrada');
      return ok({ ...exp.toJSON(), downloadUrl: exp.status === 'done' ? `/api/exports/${exp.id}/download` : null });
    } catch (e) { return fail(e); }
  });

  // --- Servicios externos opcionales (solo registrados si están configurados) ---
  const services = await getServices();

  if (services.whisper.enabled) {
    server.registerTool('whisper_transcribe', {
      description: 'Transcribe el audio de un video o audio con Whisper y devuelve el texto, los segmentos con timestamps y el SRT listo para importar (solo si el servicio whisper está configurado). Requiere mediaId (UUID del medio). Opcionalmente language (p. ej. "es", "en"; autodetección si se omite) y outputSrt (true por defecto). El resultado se puede pasar directamente a import_srt.',
      inputSchema: { mediaId: z.string().uuid().describe('UUID del medio a transcribir (debe ser video o audio ya subido)'), language: z.string().optional().describe('Código de idioma ISO-639-1; si se omite, Whisper lo detecta'), outputSrt: z.boolean().default(true).describe('Incluir también el SRT generado (default true)') }
    }, async ({ mediaId, language, outputSrt }) => {
      try {
        const result = await transcribeWithWhisper(actor.userId, mediaId, { language, outputSrt });
        return ok(outputSrt ? { text: result.text, srt: result.srt, cues: result.cues, language: result.language } : { text: result.text, language: result.language });
      } catch (e) { return fail(e); }
    });
  }

  if (services.tts.enabled) {
    server.registerTool('tts_generate', {
      description: 'Genera una narración de voz sintética con texto (TTS) y la guarda automáticamente como un medio de audio del proyecto (solo si el servicio tts está configurado). Requiere text (string no vacío). Opcionalmente voice (F1–F5 mujeres, M1–M5 hombres), language (p. ej. "es", "en") y speed (0.7–2). Devuelve el medio creado con su id, listo para usarse en add_clip.',
      inputSchema: {
        text: z.string().min(1).describe('Texto a narrar'),
        voice: z.string().optional().describe('Estilo de voz: F1–F5 (femeninas) o M1–M5 (masculinas)'),
        language: z.string().optional().describe('Idioma de la narración (p. ej. es, en)'),
        speed: z.number().min(0.7).max(2).optional().describe('Velocidad de habla (1 = normal)')
      }
    }, async ({ text, voice, language, speed }) => {
      try {
        return ok(await generateTts(actor.userId, { text, voice, language, speed }));
      } catch (e) { return fail(e); }
    });

    server.registerTool('tts_from_subtitles', {
      description: 'Genera un ÚNICO audio de voz (TTS) a partir de los subtítulos del proyecto: cada frase suena en su startMs y, si una locución no cabe en su hueco [inicio, fin], se acelera para encajar (se devuelve la lista de ajustados con la velocidad aplicada). El audio se guarda como medio de audio del proyecto y se puede usar en add_clip. Requiere projectId (UUID). Opcionalmente voice (F1–F5/M1–M5), language y speed. Puede tardar varios minutos con muchos subtítulos. Devuelve { media, filename, durationMs, cueCount, adjustments }. Solo si el servicio tts está configurado.',
      inputSchema: {
        projectId: z.string().uuid().describe('UUID del proyecto cuyos subtítulos se locutarán'),
        voice: z.string().optional().describe('Estilo de voz: F1–F5 (femeninas) o M1–M5 (masculinas)'),
        language: z.string().optional().describe('Idioma de la narración (p. ej. es, en)'),
        speed: z.number().min(0.7).max(2).optional().describe('Velocidad de habla base (1 = normal)')
      }
    }, async ({ projectId, voice, language, speed }) => {
      try {
        await projectForActor(projectId, actor);
        const { Subtitle } = getModels();
        const subs = await Subtitle.findAll({ where: { projectId }, order: [['startMs', 'ASC']] });
        if (!subs.length) throw new Error('El proyecto no tiene subtítulos');
        const cues = subs.map((s) => ({ startMs: s.startMs, endMs: s.endMs, text: s.text }));
        const result = await generateTtsFromSubtitlesMedia(actor.userId, cues, { voice, language, speed });
        return ok(result);
      } catch (e) { return fail(e); }
    });
  }

  if (services.musicgen.enabled) {
    server.registerTool('musicgen_generate', {
      description: 'Genera música o efectos de sonido con Stable Audio 3 y los guarda como un medio de audio del proyecto (solo si el servicio musicgen está configurado). Requiere prompt (descripción del audio en INGLÉS para mejor calidad). Opcionalmente seconds (1–120, default 30), model (sm-music, sm-sfx o medium) y seed (semilla para reproducibilidad). Devuelve el medio creado con su id.',
      inputSchema: {
        prompt: z.string().min(1).describe('Descripción del audio a generar (en inglés)'),
        seconds: z.number().min(1).max(120).default(30).describe('Duración en segundos (1–120)'),
        model: z.enum(['sm-music', 'sm-sfx', 'medium']).optional().describe('Modelo: sm-music (música), sm-sfx (efectos) o medium'),
        seed: z.number().int().optional().describe('Semilla para resultados reproducibles')
      }
    }, async ({ prompt, seconds, model, seed }) => {
      try {
        return ok(await generateMusic(actor.userId, { prompt, seconds, model, seed }));
      } catch (e) { return fail(e); }
    });
  }

  return server;
}

export async function handleMcpRequest(request: Request, actor: McpActor): Promise<Response> {
  const server = await createMcpServer(actor);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(request);
}

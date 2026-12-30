import fs from 'node:fs';
import path from 'node:path';
import { getModels } from './db';
import { config } from './config';
import { buildRenderArgs, getPreset, runProcess, toAss, type RenderClip } from './ffmpeg';
import { acquireHeavySlot } from './jobLock';

let busy = false;
const queue: string[] = [];

export function enqueueExport(exportId: string) {
  queue.push(exportId);
  void processNext();
}

async function processNext() {
  if (busy) return;
  const next = queue.shift();
  if (!next) return;
  busy = true;
  try {
    const releaseSlot = await acquireHeavySlot(1);
    try {
      await runExport(next);
    } finally {
      releaseSlot();
    }
  } catch (err) {
    console.error('Export error:', err);
  } finally {
    busy = false;
    if (queue.length) void processNext();
  }
}

function hasAudioStream(media: { probe: unknown }): boolean {
  const streams = (media.probe as { streams?: { codec_type?: string }[] } | null)?.streams;
  if (!streams) return true;
  return streams.some((s) => s.codec_type === 'audio');
}

function parseProgress(line: string): number | null {
  const m = line.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return null;
  return +m[1] * 3600 + +m[2] * 60 + +m[3];
}

async function runExport(exportId: string) {
  const { Export, Project, Track, Clip, Subtitle, Media } = getModels();
  const exp = await Export.findByPk(exportId);
  if (!exp || exp.status !== 'queued') return;
  let assPath: string | null = null;
  try {
    exp.status = 'running';
    exp.progress = 0;
    await exp.save();

    const project = await Project.findByPk(exp.projectId);
    if (!project) throw new Error('Proyecto no encontrado');
    const preset = getPreset(exp.preset);
    if (!preset) throw new Error('Preset no válido');

    const tracks = await Track.findAll({ where: { projectId: project.id } });
    const trackIds = tracks.map((t) => t.id);
    const clips = trackIds.length ? await Clip.findAll({ where: { trackId: trackIds } }) : [];
    const mediaIds = clips.map((c) => c.mediaId).filter(Boolean) as string[];
    const mediaList = mediaIds.length ? await Media.findAll({ where: { id: mediaIds } }) : [];
    const mediaMap = new Map(mediaList.map((m) => [m.id, m]));

    const renderClips: RenderClip[] = [];
    for (const clip of clips) {
      const track = tracks.find((t) => t.id === clip.trackId);
      if (!track || (track.kind === 'subtitle')) continue;
      const media = clip.mediaId ? mediaMap.get(clip.mediaId) : null;
      if (!media) continue;
      const kind = media.kind === 'image' ? 'image' : media.kind === 'audio' ? 'audio' : 'video';
      renderClips.push({
        mediaPath: media.storagePath,
        kind,
        timelineStart: clip.timelineStart,
        trimIn: clip.trimIn,
        trimOut: clip.trimOut > clip.trimIn ? clip.trimOut : clip.trimIn + 5,
        volume: clip.volume,
        opacity: clip.opacity,
        includeVideo: !track.hidden,
        includeAudio: !track.muted && (kind !== 'video' || hasAudioStream(media))
      });
    }

    const subtitles = await Subtitle.findAll({ where: { projectId: project.id }, order: [['startMs', 'ASC']] });
    const duration = Math.max(1, project.duration || Math.max(0, ...renderClips.map((c) => c.timelineStart + (c.trimOut - c.trimIn))));
    if (subtitles.length) {
      assPath = path.join(config.tmpDir, `${exportId}.ass`);
      fs.writeFileSync(assPath, toAss(subtitles.map((s) => ({ startMs: s.startMs, endMs: s.endMs, text: s.text })), preset.width || project.width, preset.height || project.height), 'utf8');
    }

    const output = path.join(config.exportsDir, `${exportId}.${preset.extension}`);
    const args = buildRenderArgs(renderClips, assPath, preset, output, duration, project.fps || 30);
    let lastSave = 0;
    await runProcess('ffmpeg', args, {
      onProgress: (chunk) => {
        const sec = parseProgress(chunk);
        if (sec !== null && Date.now() - lastSave > 1000) {
          lastSave = Date.now();
          exp.progress = Math.min(99, Math.round((sec / duration) * 1000) / 10);
          void exp.save();
        }
      }
    });

    exp.status = 'done';
    exp.progress = 100;
    exp.outputPath = output;
    exp.error = null;
    await exp.save();
  } catch (err) {
    exp.status = 'error';
    exp.error = err instanceof Error ? err.message : String(err);
    await exp.save();
  } finally {
    if (assPath && fs.existsSync(assPath)) fs.unlinkSync(assPath);
  }
}

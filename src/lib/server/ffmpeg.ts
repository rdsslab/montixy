import { spawn } from 'node:child_process';
import path from 'node:path';

export interface ExportPreset {
  id: string;
  label: string;
  format: 'mp4' | 'webm' | 'm4a' | 'mp3';
  extension: string;
  width?: number;
  height?: number;
  videoCodec?: string;
  audioCodec?: string;
  crf?: number;
  preset?: string;
  audioBitrate?: string;
  description: string;
}

export const EXPORT_PRESETS: ExportPreset[] = [
  { id: 'yt-1080p', label: 'YouTube 1080p (MP4 H.264)', format: 'mp4', extension: 'mp4', width: 1920, height: 1080, videoCodec: 'libx264', audioCodec: 'aac', crf: 20, preset: 'veryfast', audioBitrate: '192k', description: 'Recomendado para YouTube · H.264 + AAC · yuv420p · faststart' },
  { id: 'yt-720p', label: 'YouTube 720p (MP4 H.264)', format: 'mp4', extension: 'mp4', width: 1280, height: 720, videoCodec: 'libx264', audioCodec: 'aac', crf: 21, preset: 'veryfast', audioBitrate: '160k', description: 'Ligero y rápido · H.264 + AAC' },
  { id: 'yt-480p', label: 'YouTube 480p (MP4 H.264)', format: 'mp4', extension: 'mp4', width: 854, height: 480, videoCodec: 'libx264', audioCodec: 'aac', crf: 23, preset: 'veryfast', audioBitrate: '128k', description: 'Para equipos modestos · H.264 + AAC' },
  { id: 'yt-1440p', label: 'YouTube 1440p (MP4 H.264)', format: 'mp4', extension: 'mp4', width: 2560, height: 1440, videoCodec: 'libx264', audioCodec: 'aac', crf: 20, preset: 'veryfast', audioBitrate: '192k', description: 'Alta resolución · H.264 + AAC' },
  { id: 'yt-2160p', label: 'YouTube 4K (MP4 H.264)', format: 'mp4', extension: 'mp4', width: 3840, height: 2160, videoCodec: 'libx264', audioCodec: 'aac', crf: 22, preset: 'ultrafast', audioBitrate: '192k', description: '4K · más lento, requiere más RAM' },
  { id: 'yt-webm-1080p', label: 'YouTube 1080p (WebM VP9)', format: 'webm', extension: 'webm', width: 1920, height: 1080, videoCodec: 'libvpx-vp9', audioCodec: 'libopus', crf: 32, audioBitrate: '160k', description: 'VP9 + Opus · alternativa a MP4' },
  { id: 'yt-webm-720p', label: 'YouTube 720p (WebM VP9)', format: 'webm', extension: 'webm', width: 1280, height: 720, videoCodec: 'libvpx-vp9', audioCodec: 'libopus', crf: 33, audioBitrate: '128k', description: 'VP9 + Opus más ligero' },
  { id: 'audio-m4a', label: 'Solo audio (M4A/AAC)', format: 'm4a', extension: 'm4a', audioCodec: 'aac', audioBitrate: '192k', description: 'Podcast / audio para YouTube' },
  { id: 'audio-mp3', label: 'Solo audio (MP3)', format: 'mp3', extension: 'mp3', audioCodec: 'libmp3lame', audioBitrate: '192k', description: 'Audio compatible' }
];

export function getPreset(id: string): ExportPreset | undefined {
  return EXPORT_PRESETS.find((p) => p.id === id);
}

export function runProcess(cmd: string, args: string[], opts?: { onProgress?: (line: string) => void }): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => {
      const s = d.toString();
      stderr += s;
      opts?.onProgress?.(s);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} falló (${code}): ${stderr.slice(-1500)}`));
    });
  });
}

export async function probeMedia(filePath: string): Promise<Record<string, unknown>> {
  const { stdout } = await runProcess('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath]);
  return JSON.parse(stdout);
}

export function extractThumbnail(input: string, output: string, atSeconds = 0): Promise<void> {
  return runProcess('ffmpeg', ['-y', '-ss', String(Math.max(0, atSeconds)), '-i', input, '-frames:v', '1', '-vf', 'scale=1280:-2', '-q:v', '2', output]).then(() => undefined);
}

export function formatSeconds(sec: number): string {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${r.toFixed(3).padStart(6, '0')}`;
}

export function escapeAssText(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\{/g, '\\{').replace(/\}/g, '\\}').replace(/\n/g, '\\N');
}

export function toAss(cues: { startMs: number; endMs: number; text: string }[], width = 1920, height = 1080): string {
  const assTime = (ms: number) => {
    const cs = Math.round(Math.max(0, ms) / 10);
    const h = Math.floor(cs / 360000);
    const m = Math.floor((cs % 360000) / 6000);
    const s = Math.floor((cs % 6000) / 100);
    const c = cs % 100;
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
  };
  const fontSize = Math.round(height * 0.055);
  const marginV = Math.round(height * 0.07);
  const header = `[Script Info]
Title: Subtítulos
ScriptType: v4.00+
PlayResX: ${width}
PlayResY: ${height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,${fontSize},&H00FFFFFF,&H000000FF,&H00000000,&H64000000,1,0,0,0,100,100,0,0,1,2,1,2,40,40,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;
  return header + cues.map((c) => `Dialogue: 0,${assTime(c.startMs)},${assTime(c.endMs)},Default,,0,0,0,,${escapeAssText(c.text)}`).join('\n') + '\n';
}

export interface RenderClip {
  mediaPath: string;
  kind: 'video' | 'audio' | 'image';
  timelineStart: number;
  trimIn: number;
  trimOut: number;
  volume: number;
  opacity: number;
  includeVideo?: boolean;
  includeAudio?: boolean;
}

export function escapeFilterPath(p: string): string {
  return p.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

export function buildRenderArgs(clips: RenderClip[], assPath: string | null, preset: ExportPreset, output: string, duration: number, fps = 30): string[] {
  const audioOnly = preset.format === 'm4a' || preset.format === 'mp3';
  const args: string[] = ['-y', '-hide_banner'];
  const vInputs: { index: number; clip: RenderClip }[] = [];
  const aInputs: { index: number; clip: RenderClip }[] = [];
  let inputIndex = 0;

  for (const clip of clips) {
    const isImage = clip.kind === 'image';
    const isVideo = clip.kind === 'video';
    const dur = Math.max(0.1, clip.trimOut - clip.trimIn);
    const useV = !audioOnly && (clip.includeVideo ?? true) && (isImage || isVideo);
    const useA = (clip.includeAudio ?? true) && (isVideo || !isImage);
    if (!useV && !useA) continue;

    if (isImage && useV) {
      args.push('-loop', '1', '-t', String(dur), '-i', clip.mediaPath);
      vInputs.push({ index: inputIndex++, clip });
    } else if (isVideo) {
      const inputArgs = ['-ss', formatSeconds(clip.trimIn), '-t', String(dur), '-i', clip.mediaPath];
      if (useV) { args.push(...inputArgs); vInputs.push({ index: inputIndex++, clip }); }
      if (useA) { args.push(...inputArgs); aInputs.push({ index: inputIndex++, clip }); }
    } else if (useA) {
      args.push('-ss', formatSeconds(clip.trimIn), '-t', String(dur), '-i', clip.mediaPath);
      aInputs.push({ index: inputIndex++, clip });
    }
  }

  const W = preset.width || 1920;
  const H = preset.height || 1080;
  const filters: string[] = [];

  if (!audioOnly) {
    if (vInputs.length) {
      let current: string | null = null;
      vInputs.forEach(({ index, clip }, i) => {
        const dur = Math.max(0.1, clip.trimOut - clip.trimIn);
        const opacity = Math.max(0, Math.min(1, clip.opacity));
        const delayMs = Math.round(clip.timelineStart * 1000);
        filters.push(`[${index}:v]fps=${fps},scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=rgba,colorchannelmixer=aa=${opacity},setpts=PTS-STARTPTS+${clip.timelineStart}/TB[v${i}]`);
        if (current === null) current = `v${i}`;
        else {
          filters.push(`[${current}][v${i}]overlay=0:0:enable='between(t,${clip.timelineStart},${clip.timelineStart + dur})'[mixv${i}]`);
          current = `mixv${i}`;
        }
        void delayMs;
      });
      if (assPath) filters.push(`[${current}]ass=filename='${escapeFilterPath(assPath)}'[subv]`);
      else filters.push(`[${current}]null[subv]`);
      filters.push(`[subv]format=yuv420p[vout]`);
    } else {
      if (assPath) filters.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${Math.max(1, duration)},ass=filename='${escapeFilterPath(assPath)}',format=yuv420p[vout]`);
      else filters.push(`color=c=black:s=${W}x${H}:r=${fps}:d=${Math.max(1, duration)},format=yuv420p[vout]`);
    }
  }

  if (aInputs.length) {
    aInputs.forEach(({ index, clip }, i) => {
      const dur = Math.max(0.1, clip.trimOut - clip.trimIn);
      const vol = Math.max(0, Math.min(4, clip.volume));
      const delay = Math.round(clip.timelineStart * 1000);
      filters.push(`[${index}:a]atrim=0:${dur},asetpts=PTS-STARTPTS,adelay=${delay}|${delay},volume=${vol}[a${i}]`);
    });
    const mixInputs = aInputs.map((_, i) => `[a${i}]`).join('');
    filters.push(`${mixInputs}amix=inputs=${aInputs.length}:normalize=0:duration=longest,alimiter=limit=0.95[aout]`);
  } else {
    filters.push(`anullsrc=r=48000:cl=stereo:d=${Math.max(1, duration)}[aout]`);
  }

  args.push('-filter_complex', filters.join(';'));
  if (!audioOnly) args.push('-map', '[vout]');
  args.push('-map', '[aout]');

  if (preset.format === 'mp4') {
    args.push('-c:v', preset.videoCodec || 'libx264', '-preset', preset.preset || 'veryfast', '-crf', String(preset.crf || 20), '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-movflags', '+faststart');
    args.push('-c:a', preset.audioCodec || 'aac', '-b:a', preset.audioBitrate || '192k', '-ar', '48000');
  } else if (preset.format === 'webm') {
    args.push('-c:v', preset.videoCodec || 'libvpx-vp9', '-crf', String(preset.crf || 32), '-b:v', '0', '-row-mt', '1', '-pix_fmt', 'yuv420p');
    args.push('-c:a', preset.audioCodec || 'libopus', '-b:a', preset.audioBitrate || '160k');
  } else if (preset.format === 'm4a') {
    args.push('-vn', '-c:a', 'aac', '-b:a', preset.audioBitrate || '192k');
  } else {
    args.push('-vn', '-c:a', 'libmp3lame', '-b:a', preset.audioBitrate || '192k');
  }
  args.push('-t', String(Math.max(1, duration)));
  args.push(output);
  return args;
}

/**
 * Proxy de vista previa: resolución contenida, GOP corto (0,5 s) para seek instantáneo,
 * ultrafast y pocos hilos para no asfixiar un i3/8GB. La exportación siempre usa el original.
 */
export function generateProxy(input: string, output: string, maxWidth = 854): Promise<void> {
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input,
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', `scale='min(${maxWidth},iw)':-2`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28', '-maxrate', '700k', '-bufsize', '1400k',
    '-g', '15', '-keyint_min', '15', '-sc_threshold', '0',
    '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-ar', '44100',
    '-threads', '2', '-movflags', '+faststart',
    output
  ];
  return runProcess('ffmpeg', args).then(() => undefined);
}

/** Miniatura reducida para imágenes muy grandes (evita decodificar 20 MP en el navegador). */
export function makeImagePreview(input: string, output: string, maxSize = 1280): Promise<void> {
  return runProcess('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input, '-vf', `scale='min(${maxSize},iw)':'min(${maxSize},ih)':force_original_aspect_ratio=decrease`,
    '-frames:v', '1', '-q:v', '3', output
  ]).then(() => undefined);
}

/** Audio mono 16 kHz ligero para enviar a Whisper cuando el original supera el límite del contenedor. */
export function extractLightAudio(input: string, output: string): Promise<void> {
  return runProcess('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-i', input, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '48k',
    output
  ]).then(() => undefined);
}

import { describe, it, expect } from 'vitest';
import {
  formatSeconds,
  escapeFilterPath,
  escapeAssText,
  toAss,
  getPreset,
  EXPORT_PRESETS,
  buildRenderArgs
} from '$lib/server/ffmpeg';

describe('ffmpeg helpers', () => {
  describe('formatSeconds', () => {
    it('formats seconds to HH:MM:SS.mmm', () => {
      expect(formatSeconds(0)).toBe('00:00:00.000');
      expect(formatSeconds(1.5)).toBe('00:00:01.500');
      expect(formatSeconds(65.123)).toBe('00:01:05.123');
      expect(formatSeconds(3661)).toBe('01:01:01.000');
    });
  });

  describe('escapeFilterPath', () => {
    it('replaces each backslash with two', () => {
      const result = escapeFilterPath('a\\b');
      expect(result).toMatch(/^a\\\\b$/); // a + 2 backslashes + b
    });

    it('replaces each colon with \\:', () => {
      const result = escapeFilterPath('/path:with:colons');
      expect(result).toMatch(/\/path\\:with\\:colons/);
    });

    it("replaces each single quote with \\'", () => {
      const result = escapeFilterPath("don't");
      expect(result).toMatch(/don\\'t/);
    });
  });

  describe('escapeAssText', () => {
    it('escapes ASS special chars', () => {
      expect(escapeAssText('{hello}')).toBe('\\{hello\\}');
      expect(escapeAssText('a\nb')).toBe('a\\Nb');
    });
  });

  describe('toAss', () => {
    it('generates valid ASS with correct time format', () => {
      const cues = [
        { startMs: 1000, endMs: 2000, text: 'Hello' },
        { startMs: 3000, endMs: 4000, text: 'World' }
      ];
      const ass = toAss(cues, 1920, 1080);
      expect(ass).toContain('[Script Info]');
      expect(ass).toContain('Style: Default,DejaVu Sans');
      expect(ass).toContain('Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello');
      expect(ass).toContain('Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,World');
    });

    it('handles special chars in text', () => {
      const ass = toAss([{ startMs: 0, endMs: 1000, text: 'A {bold} test' }]);
      expect(ass).toContain('A \\{bold\\} test');
    });
  });

  describe('getPreset / EXPORT_PRESETS', () => {
    it('exposes known presets', () => {
      expect(EXPORT_PRESETS.length).toBeGreaterThanOrEqual(8);
      expect(getPreset('yt-1080p')).toEqual(
        expect.objectContaining({ id: 'yt-1080p', width: 1920, height: 1080 })
      );
      expect(getPreset('audio-mp3')).toEqual(expect.objectContaining({ format: 'mp3' }));
    });

    it('returns undefined for unknown', () => {
      expect(getPreset('no-such-preset')).toBeUndefined();
    });
  });

  describe('buildRenderArgs', () => {
    const preset = getPreset('yt-1080p')!;

    it('builds args for a single video clip', () => {
      const clips = [{
        mediaPath: '/media/video.mp4',
        kind: 'video' as const,
        timelineStart: 0,
        trimIn: 0,
        trimOut: 5,
        volume: 1,
        opacity: 1,
        includeVideo: true,
        includeAudio: true
      }];
      const args = buildRenderArgs(clips, null, preset, '/out/out.mp4', 5, 30);
      expect(args.join('')).toContain('-ss');
      expect(args.join('')).toContain('00:00:00.000');
      expect(args.join('')).toContain('-t');
      expect(args.join('')).toContain('5');
      expect(args.join('')).toContain('-i');
      expect(args.join('')).toContain('/media/video.mp4');
      expect(args.join('')).toContain('-filter_complex');
      expect(args.join('')).toContain('amix');
      expect(args.join('')).toContain('alimiter');
      expect(args.join('')).toContain('libx264');
      expect(args.join('')).toContain('movflags');
      expect(args.join('')).toContain('+faststart');
      expect(args.join('')).toContain('/out/out.mp4');
    });

    it('builds audio-only args (mp3 preset)', () => {
      const audioPreset = getPreset('audio-mp3')!;
      const clips = [{
        mediaPath: '/media/audio.mp4',
        kind: 'video' as const,
        timelineStart: 0,
        trimIn: 0,
        trimOut: 10,
        volume: 1,
        opacity: 1,
        includeVideo: false,
        includeAudio: true
      }];
      const args = buildRenderArgs(clips, null, audioPreset, '/out/out.mp3', 10);
      expect(args.join('')).toContain('-vn');
      expect(args.join('')).toContain('libmp3lame');
      expect(args.join('')).not.toContain('-c:v');
    });

    it('handles image clips with loop and duration', () => {
      const clips = [{
        mediaPath: '/media/img.png',
        kind: 'image' as const,
        timelineStart: 2,
        trimIn: 0,
        trimOut: 3,
        volume: 0,
        opacity: 0.8,
        includeVideo: true,
        includeAudio: false
      }];
      const args = buildRenderArgs(clips, null, preset, '/out/out.mp4', 5);
      // image input with -loop 1 -t <dur>
      expect(args.join('')).toContain('-loop');
      expect(args.join('')).toContain('1');
      expect(args.join('')).toContain('-t');
      expect(args.join('')).toContain('3');
      // opacity filter via colorchannelmixer
      const fcIdx = args.findIndex((a: string) => a.includes('-filter_complex'));
      expect(fcIdx).toBeGreaterThan(-1);
      const fc = args[fcIdx + 1];
      expect(fc).toContain('colorchannelmixer=aa=0.8');
    });

    it('includes ASS subtitles when assPath provided', () => {
      const clips = [{
        mediaPath: '/media/video.mp4',
        kind: 'video' as const,
        timelineStart: 0,
        trimIn: 0,
        trimOut: 5,
        volume: 1,
        opacity: 1
      }];
      const args = buildRenderArgs(clips, '/tmp/sub.ass', preset, '/out/out.mp4', 5);
      expect(args.join('')).toContain('ass=filename=');
    });
  });
});

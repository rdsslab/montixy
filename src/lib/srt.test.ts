import { describe, it, expect } from 'vitest';
import { parseSrt, toSrt, formatTimestamp, parseTimestamp } from '$lib/srt';

describe('srt.ts (parse/format)', () => {
  it('parseSrt parses cues with index lines', () => {
    const content = '1\n00:00:01,000 --> 00:00:04,000\nFirst line\n\n2\n00:00:05,500 --> 00:00:06,750\nSecond line\n';
    const cues = parseSrt(content);
    expect(cues).toHaveLength(2);
    expect(cues[0].startMs).toBe(1000);
    expect(cues[0].endMs).toBe(4000);
    expect(cues[0].text).toBe('First line');
    expect(cues[1].startMs).toBe(5500);
    expect(cues[1].endMs).toBe(6750);
    expect(cues[1].text).toBe('Second line');
  });

  it('parseSrt filters invalid cues and sorts by start', () => {
    const content = '1\n00:00:10,000 --> 00:00:12,000\nA\n\n2\n00:00:11,000 --> 00:00:13,000\nB\n\n3\n00:00:09,000 --> 00:00:08,000\nC-bad-end\n';
    const cues = parseSrt(content);
    expect(cues.map((c) => c.startMs)).toEqual([10000, 11000]); // C descartado (end<start)
  });

  it('parseSrt handles CRLF, BOM, multiline text and missing index', () => {
    const content = '\uFEFF00:00:01,000 --> 00:00:02,000\r\nHola\r\nmundo\r\n\r\n00:00:03,000 --> 00:00:04,000\r\nSegundo\r\n';
    const cues = parseSrt(content);
    expect(cues).toHaveLength(2);
    expect(cues[0].text).toBe('Hola\nmundo');
    expect(cues[1].text).toBe('Segundo');
  });

  it('toSrt renumbers and formats timestamps sorted by start', () => {
    const cues = [
      { startMs: 5000, endMs: 6000, text: 'later' },
      { startMs: 1000, endMs: 2000, text: 'first' }
    ];
    const srt = toSrt(cues);
    expect(srt).toContain('1\n00:00:01,000 --> 00:00:02,000\nfirst\n');
    expect(srt).toContain('2\n00:00:05,000 --> 00:00:06,000\nlater\n');
  });

  it('formatTimestamp produces HH:MM:SS,mmm', () => {
    expect(formatTimestamp(0)).toBe('00:00:00,000');
    expect(formatTimestamp(1234)).toBe('00:00:01,234');
    expect(formatTimestamp(61000)).toBe('00:01:01,000');
    expect(formatTimestamp(3661000)).toBe('01:01:01,000');
    expect(formatTimestamp(-50)).toBe('00:00:00,000');
  });

  it('parseTimestamp accepts , or . separators', () => {
    expect(parseTimestamp('00:00:01,000')).toBe(1000);
    expect(parseTimestamp('00:00:01.500')).toBe(1500);
    expect(parseTimestamp('1:02:03,004')).toBe(3723004);
    expect(parseTimestamp('00:00:01')).toBe(0); // sin fracción no es timestamp válido
    expect(parseTimestamp('nada')).toBe(0);
  });
});

import fs from 'node:fs';
import { Readable } from 'node:stream';

export function serveFile(request: Request, filePath: string, downloadName?: string): Response {
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    return new Response('No encontrado', { status: 404 });
  }
  const stat = fs.statSync(filePath);
  const size = stat.size;
  const ext = filePath.split('.').pop()?.toLowerCase() || '';
  const mimeMap: Record<string, string> = {
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo',
    mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
    srt: 'application/x-subrip', vtt: 'text/vtt', json: 'application/json'
  };
  const contentType = mimeMap[ext] || 'application/octet-stream';
  const headers = new Headers({
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'cache-control': 'private, max-age=3600'
  });
  if (downloadName) headers.set('content-disposition', `attachment; filename="${downloadName.replace(/["\r\n]/g, '')}"`);

  const rangeHeader = request.headers.get('range');
  if (rangeHeader) {
    const m = rangeHeader.match(/bytes=(\d*)-(\d*)/);
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1;
      if (start <= end && start < size) {
        headers.set('content-range', `bytes ${start}-${end}/${size}`);
        headers.set('content-length', String(end - start + 1));
        return new Response(Readable.toWeb(fs.createReadStream(filePath, { start, end })) as ReadableStream, { status: 206, headers });
      }
      return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
    }
  }
  headers.set('content-length', String(size));
  return new Response(Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream, { headers });
}

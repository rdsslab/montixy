export function mediaUrl(storageOrRel: string | null | undefined): string | null {
  if (!storageOrRel) return null;
  if (storageOrRel.startsWith('/media/')) return storageOrRel;
  const norm = storageOrRel.replace(/\\/g, '/');
  const idx = norm.indexOf('/media/');
  if (idx >= 0) return '/media/' + norm.slice(idx + 7);
  const t = norm.indexOf('/thumbs/');
  if (t >= 0) return '/media/thumbs/' + norm.slice(t + 8);
  const p = norm.indexOf('/proxies/');
  if (p >= 0) return '/media/proxies/' + norm.slice(p + 9);
  const f = norm.lastIndexOf('/');
  return '/media/' + norm.slice(f + 1);
}

/** Serializable de un registro Media con URLs de reproducción y proxy. */
export function serializeMedia(m: unknown) {
  const raw = m as { toJSON?: () => Record<string, unknown> } & Record<string, unknown>;
  const j = (raw.toJSON ? raw.toJSON() : raw) as Record<string, unknown>;
  const proxyUrl = mediaUrl(typeof j.proxyPath === 'string' ? j.proxyPath : null);
  const previewUrl = mediaUrl(typeof j.previewPath === 'string' ? j.previewPath : null);
  return {
    ...j,
    proxyUrl,
    previewUrl,
    playbackUrl: proxyUrl || `/api/media/${j.id}/file`,
    url: `/api/media/${j.id}/file`
  };
}

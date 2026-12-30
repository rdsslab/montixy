/**
 * Escala de zoom compartida por las timelines (pistas y subtítulos).
 * Cada timeline mantiene su propio zoom (independiente), pero ambas usan la
 * misma conversión para que el porcentaje signifique lo mismo en las dos.
 *
 * 100% = 50 px/s (escala cómoda de edición).
 * Rango 10%–200%  →  5–100 px/s.
 */
export const BASE_PX_PER_SEC = 50;
export const ZOOM_MIN = 10;
export const ZOOM_MAX = 200;
export const ZOOM_STEP = 5;

/** Convierte un porcentaje de zoom (10–200) a píxeles por segundo. */
export function pctToPxPerSec(pct: number): number {
  return (pct / 100) * BASE_PX_PER_SEC;
}

/** Limita un porcentaje de zoom al rango válido [ZOOM_MIN, ZOOM_MAX]. */
export function clampZoom(pct: number): number {
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pct));
}
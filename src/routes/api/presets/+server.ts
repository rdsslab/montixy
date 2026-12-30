import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { EXPORT_PRESETS } from '$lib/server/ffmpeg';

export const GET: RequestHandler = () => json(EXPORT_PRESETS);

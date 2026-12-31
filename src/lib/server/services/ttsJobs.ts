import crypto from 'node:crypto';
import type { SubtitleTtsResult } from './clients';

/** Trabajo de generación de audio desde subtítulos (se sigue por polling desde la UI).
 *  Vive en memoria: suficiente para una instancia monoproceso; los trabajos terminados se
 *  podan automáticamente. */
export interface TtsJob {
  id: string;
  ownerId: string;
  projectId: string;
  status: 'running' | 'done' | 'error';
  total: number;
  done: number;
  result?: SubtitleTtsResult;
  error?: string;
  createdAt: number;
}

const jobs = new Map<string, TtsJob>();
const MAX_AGE_MS = 60 * 60 * 1000; // 1 h
const MAX_JOBS = 50;

function prune() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (job.status !== 'running' && now - job.createdAt > MAX_AGE_MS) jobs.delete(id);
  }
  if (jobs.size > MAX_JOBS) {
    const oldest = [...jobs.entries()]
      .filter(([, j]) => j.status !== 'running')
      .sort((a, b) => a[1].createdAt - b[1].createdAt);
    let excess = jobs.size - MAX_JOBS;
    for (const [id] of oldest) {
      if (excess <= 0) break;
      jobs.delete(id);
      excess--;
    }
  }
}

export function createTtsJob(ownerId: string, projectId: string, total: number): TtsJob {
  prune();
  const job: TtsJob = {
    id: crypto.randomUUID(),
    ownerId,
    projectId,
    status: 'running',
    total,
    done: 0,
    createdAt: Date.now()
  };
  jobs.set(job.id, job);
  return job;
}

export function getTtsJob(id: string): TtsJob | undefined {
  return jobs.get(id);
}
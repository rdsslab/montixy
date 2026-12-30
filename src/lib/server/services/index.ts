import { getModels } from '../db';
import { config } from '../config';

export type ServiceKey = 'whisper' | 'tts' | 'musicgen';

export interface ServiceInfo {
  key: ServiceKey;
  name: string;
  description: string;
  url: string;
  enabled: boolean;
  source: 'env' | 'db' | 'none';
  options: Record<string, unknown>;
}

const NAMES: Record<ServiceKey, { name: string; description: string }> = {
  whisper: { name: 'Whisper (transcripción)', description: 'Transcribe audio a subtítulos/SRT usando el contenedor whisper-local.' },
  tts: { name: 'TTS (voz sintética)', description: 'Genera locuciones a partir de texto usando el contenedor TTS.' },
  musicgen: { name: 'MusicGen (música de fondo)', description: 'Genera música de fondo a partir de una descripción.' }
};

export async function getServices(): Promise<Record<ServiceKey, ServiceInfo>> {
  const { ServiceConfig } = getModels();
  const rows = await ServiceConfig.findAll();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const envMap: Record<ServiceKey, string> = {
    whisper: config.services.whisperUrl,
    tts: config.services.ttsUrl,
    musicgen: config.services.musicgenUrl
  };

  const out = {} as Record<ServiceKey, ServiceInfo>;
  for (const key of ['whisper', 'tts', 'musicgen'] as ServiceKey[]) {
    const row = byKey.get(key);
    const url = (row?.url || envMap[key] || '').replace(/\/$/, '');
    out[key] = {
      key,
      ...NAMES[key],
      url,
      enabled: Boolean(url && (row ? row.enabled : true)),
      source: row?.url ? 'db' : envMap[key] ? 'env' : 'none',
      options: (row?.options as Record<string, unknown>) || {}
    };
  }
  return out;
}

export async function isServiceEnabled(key: ServiceKey): Promise<boolean> {
  const services = await getServices();
  return services[key].enabled;
}

/** Llama a un endpoint POST genérico del servicio configurado. */
export async function callService(key: ServiceKey, subPath: string, body: unknown, opts?: { timeoutMs?: number }): Promise<Response> {
  const services = await getServices();
  const svc = services[key];
  if (!svc.enabled) throw new Error(`Servicio ${key} no configurado`);
  const url = `${svc.url}${subPath.startsWith('/') ? subPath : '/' + subPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts?.timeoutMs || 300_000);
  try {
    return await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }
}

# Montixy (PWA + backend Linux + MCP)

Editor de video multipista con visor, subtítulos SRT editables arrastrando con el mouse, pistas de video/audio/imagen, metadatos estilo YouTube Studio, exportación con ffmpeg (presets YouTube), PWA instalable con caché offline mínimo, usuarios/tokens y servidor MCP remoto.

## Stack
- **Frontend + Backend**: SvelteKit 3 + Svelte 5 (runes) + TypeScript, `adapter-node`.
- **ORM**: Sequelize 6 (`sqlite` por defecto, `postgres` opcional).
- **Video**: `ffmpeg` / `ffprobe` en el servidor (cola de exportación de 1 trabajo para no saturar i3/8GB).
- **Auth**: login con cookie httpOnly; superadmin crea usuarios y tokens de acceso.
- **PWA**: manifest + service worker con caché offline mínimo (app shell, lista de proyectos, metadatos y presets).
- **i18n**: Español / Inglés.
- **MCP**: Streamable HTTP en `/mcp` con token Bearer, herramientas dinámicas según servicios configurados.

## Requisitos
- Node 20+ (probado con Node 24)
- `ffmpeg` y `ffprobe` instalados (en Docker ya vienen incluidos)

## Arranque local
```bash
cp .env.example .env
# edita ADMIN_PASSWORD y SESSION_SECRET
npm install
npm run dev
```
Abre `http://localhost:5173`, inicia sesión con `ADMIN_USER` / `ADMIN_PASSWORD`.

## Producción / Docker
```bash
docker compose up -d --build
```
Datos persistentes en volumen `videoeditor_data` (`/app/data`): `app.db`, `media/`, `thumbs/`, `proxies/`, `exports/`, `tmp/`.

Para cambiar a PostgreSQL: descomenta el servicio `postgres` en `docker-compose.yml` y define `DATABASE_URL`.

### Variables principales
| Variable | Significado |
|---|---|
| `ADMIN_USER`, `ADMIN_PASSWORD` | Superadministrador inicial (sembrado al primer arranque) |
| `SESSION_SECRET` | Secreto de sesión |
| `DATA_DIR` | Directorio de datos (por defecto `./data`) |
| `DATABASE_URL` | Si se define, usa Postgres en lugar de SQLite |
| `MCP_TOKEN` | Token maestro opcional para `/mcp` (también se pueden crear tokens desde la UI) |
| `WHISPER_URL`, `TTS_URL`, `MUSICGEN_URL` | URLs opcionales de los contenedores de IA (`whisper-local`, `supertonic-tts`, `stable-audio-3-cpu`). Si están vacíos, esos servicios y sus herramientas MCP permanecen desactivados. Los ajustes guardados en `/settings` (BD) sobrescriben estas variables. |

## Funcionalidades
- **Visor y línea de tiempo multipista**: video, audio, imágenes y subtítulos; mover, recortar bordes, dividir en el playhead (`✂`), copiar/cortar/pegar; silenciar/ocultar pistas y volumen por clip; audio multipista sincronizado en el preview.
- **Subtítulos SRT**: importar archivo `.srt` o pegar texto, exportar `.srt`, editar texto y tiempos, **arrastrar bloques y bordes con el mouse** (con snapping al playhead y otros subtítulos), subítulo activo resaltado y clic para saltar.
- **Metadatos YouTube Studio**: nombre del proyecto, título, descripción, etiquetas, miniatura propia o generada con ffmpeg en el instante deseado.
- **Exportación**: presets MP4 H.264/AAC (480p–4K), WebM VP9/Opus, audio M4A/MP3; subtítulos quemados con libass; respeta mute/hidden de pistas y volumen de clips; descarga directa.
- **Medios grandes**: subida multipart en streaming a disco (sin bufferizar GB en RAM), proxies ligeros generados en segundo plano para el visor (GOP 0,5 s, ≤854 px), HTTP Range 206; la exportación siempre usa el archivo original.
- **Servicios IA bajo demanda**: adaptadores exactos para `whisper-local` (`POST /v1/audio/transcriptions` → segmentos/SRT), `supertonic-tts` (`POST /v1/tts` → WAV) y `stable-audio-3-cpu` (`POST /v1/jobs` → WAV). Se activan solo si configuras su URL en Ajustes o `.env`; si no, no aparecen en la UI ni como herramientas MCP.
- **PWA instalable**: botón de instalar del navegador; offline mínimo para listar proyectos y leer/editar campos de texto cacheados.

## Servidor MCP remoto
Endpoint: `POST http://<host>:3000/mcp` (Streamable HTTP, stateless JSON).
Autenticación: `Authorization: Bearer <token>` (token creado por el superadmin en `/settings` o `MCP_TOKEN`).

Ejemplo de configuración cliente:
```json
{
  "mcpServers": {
    "videoeditor": {
      "url": "http://<host>:3000/mcp",
      "headers": { "Authorization": "Bearer <token>" }
    }
  }
}
```

**Herramientas base**: `list_projects`, `get_project`, `create_project`, `update_project_metadata`, `list_media`, `probe_media`, `generate_thumbnail`, `import_srt`, `export_srt`, `list_subtitles`, `update_subtitle`, `add_track`, `add_clip`, `split_clip`, `delete_clip`, `list_export_presets`, `export_project`, `get_export_status`.

**Solo si el servicio está configurado**: `whisper_transcribe`, `tts_generate`, `musicgen_generate`.

## Notas de rendimiento (i3 / 8 GB)
- Un único cerrojo exclusivo para trabajos pesados de ffmpeg: **exportación > proxy**, nunca dos procesos a la vez.
- Subida streaming a disco con `busboy`: archivos de varios GB no llenan la RAM.
- Los vídeos largos/grandes generan automáticamente un proxy ≤854 px, ~600 kbps y GOP de 0,5 s para el visor; la exportación siempre usa el original. Se puede forzar/reintentar desde el botón ⚡ junto al medio.
- HTTP Range (206) para media, proxies y exportaciones.
- En `docker-compose.yml` se puede limitar CPU/RAM si hace falta añadiendo `deploy.resources.limits`.

## Limitaciones conocidas
- Los cambios de pistas/clips se guardan al soltar el ratón; subtítulos y metadatos se guardan con el botón Guardar.
- La cola de exportación y la de proxies están en memoria: si se reinicia el servidor durante un render, ese trabajo queda marcado como `running`.
- Whisper-local limita a 100 MB por petición; para vídeos grandes se extrae previamente un MP3 mono a 16 kHz.

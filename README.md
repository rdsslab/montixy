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

## Tests
```bash
npm test          # una pasada (Vitest)
npm run test:watch  # modo vigilancia
```
Cubren: SRT (parseo/escritura), args de ffmpeg (presets, render, ASS), utilidades de auth y la guarda de permisos (`requireApiUser`/`requireSuperAdmin`/`requirePageUser`).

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
| `BACKUP_ENABLED` | `true` (por defecto) para activar el backup automático programado de la BD. |
| `BACKUP_INTERVAL_HOURS` | Cada cuántas horas se copia la BD automáticamente (por defecto `6`). |
| `BACKUP_KEEP` | Nº de copias de la BD a conservar (rotación; por defecto `7`). |
| `BACKUP_DIR` | Directorio de las copias de la BD (por defecto `<DATA_DIR>/backups`). |

## Funcionalidades
- **Visor y línea de tiempo multipista**: video, audio, imágenes y subtítulos; mover, recortar bordes, dividir en el playhead (`✂`), copiar/cortar/pegar; silenciar/ocultar pistas y volumen por clip; audio multipista sincronizado en el preview.
- **Subtítulos SRT**: importar archivo `.srt` o pegar texto, exportar `.srt`, editar texto y tiempos, **arrastrar bloques y bordes con el mouse** (con snapping al playhead y otros subtítulos), subítulo activo resaltado y clic para saltar.
- **Metadatos YouTube Studio**: nombre del proyecto, título, descripción, etiquetas, miniatura propia o generada con ffmpeg en el instante deseado.
- **Exportación**: presets MP4 H.264/AAC (480p–4K), WebM VP9/Opus, audio M4A/MP3; subtítulos quemados con libass; respeta mute/hidden de pistas y volumen de clips; descarga directa.
- **Medios grandes**: subida multipart en streaming a disco (sin bufferizar GB en RAM), **subida reanudable por fragmentos** (vía API o `scripts/montixy-upload.sh`, reanuda si se corta), proxies ligeros generados en segundo plano para el visor (GOP 0,5 s, ≤854 px), HTTP Range 206; la exportación siempre usa el archivo original. Dedup por SHA-256. Detalles en [Subida de medios](#subida-de-medios).
- **Servicios IA bajo demanda**: adaptadores exactos para `whisper-local` (`POST /v1/audio/transcriptions` → segmentos/SRT), `supertonic-tts` (`POST /v1/tts` → WAV) y `stable-audio-3-cpu` (`POST /v1/jobs` → WAV). Se activan solo si configuras su URL en Ajustes o `.env`; si no, no aparecen en la UI ni como herramientas MCP.
- **PWA instalable**: botón de instalar del navegador; offline mínimo para listar proyectos y leer/editar campos de texto cacheados.

## Subida de medios

Hay tres vías para meter archivos en la biblioteca de Medios; todas deduplican por contenido (SHA-256) y sondan duración/resolución (miniatura en vídeo/imagen grande, proxy en vídeo largo/grande).

1. **Web**: botón *Medios* → subir (multipart en streaming, con barra de progreso).
2. **API multipart** (un solo golpe, ideal desde scripts): `POST /api/media` con `Authorization: Bearer <token>` y cabecera `Origin` coincidente (CSRF).
   ```bash
   curl -H "Origin: http://localhost:3000" -H "Authorization: Bearer <TOKEN>" \
     -F "files=@/ruta/video.mp4" http://localhost:3000/api/media
   ```
3. **API reanudable por fragmentos** (recomendada para archivos de varios GB o conexiones inestables): se sube en trozos y **reanuda** si se corta. Endpoints bajo `/api/uploads` (`POST` inicia, `PUT /chunks/[index]` sube un fragmento, `GET` da el estado, `POST /complete` ensambla y crea el medio, `DELETE` aborta). Autenticación por cookie o token Bearer.

### Script reanudable `scripts/montixy-upload.sh`

Cliente listo para usar: parte el archivo con `dd`, sube fragmento a fragmento **con reintentos** y **reanuda entre ejecuciones** (guarda el estado en `/tmp`).

```bash
# 1) Crea un token en Ajustes → Tokens de acceso (superadmin) y expórtalo:
export MONTIXY_URL="http://localhost:3000"   # o http://<ip-intranet>:3000
export MONTIXY_TOKEN="<tu-token>"

# 2) Sube (si se corta, repite el mismo comando y continúa donde quedó):
bash scripts/montixy-upload.sh /ruta/al/video.mp4
```

> **Nota nube (Heroku u otro):** el filesystem es efímero, así que los fragmentos en disco requerirían almacenamiento externo (p. ej. S3) para que la reanudación survive un reinicio. En intranet/local funciona tal cual.

### Ejemplo: que un agente de IA (OpenCode) suba un archivo

Como OpenCode tiene herramienta de shell y este repositorio, puede lanzar la subida él mismo. Tras exporting `MONTIXY_URL`/`MONTIXY_TOKEN` (o pasándole el token en el mensaje), basta con pedir:

> **„Sube a Montixy el vídeo `/home/edwinspire/Videos/EditorVideos/mi_video.mp4`"**

y OpenCode ejecuta `bash scripts/montixy-upload.sh <ruta>`. El medio queda disponible en la biblioteca (y vía MCP con `list_media` / `add_clip`).

## Copias de seguridad

- **Automática (BD)**: la app copia la base de datos de forma consistente (`VACUUM INTO`, sin bloquear) cada `BACKUP_INTERVAL_HOURS` horas en `<DATA_DIR>/backups`, conservando las `BACKUP_KEEP` más recientes (rotación). Se puede forzar con `POST /api/admin/backup` y listar con `GET /api/admin/backup` (ambos solo superadmin).
- **Completa (BD + medios)**: `scripts/backup.sh` copia `DATA_DIR` (app.db + `media/` + `thumbs/`; los proxies/exports son regenerables y se omiten) a un destino con rotación (`BACKUP_KEEP_FULL`). Para cron o manual:
  ```bash
  DATA_DIR=/home/edwinspire/Videos/video_editor BACKUP_DEST=/backup/montixy bash scripts/backup.sh
  # cron domingos 3:00: 0 3 * * 0 DATA_DIR=… BACKUP_DEST=… bash …/scripts/backup.sh
  ```
- **Restaurar**: detén la app, sustituye `<DATA_DIR>/app.db` por la copia y reinicia.
- **Robustez tras reinicio**: las exportaciones y proxies en cola (o a medio lanzar) se **reencolan automáticamente** al arrancar, así ningún trabajo queda colgado.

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

**Herramientas base** (25): cubren todo el editor.
- *Proyectos*: `list_projects`, `get_project`, `create_project`, `update_project_metadata`, `delete_project`.
- *Medios*: `list_media`, `probe_media`, `generate_thumbnail`, `upload_media` (`path` local / `url` / `base64`).
- *Subtítulos*: `import_srt`, `export_srt`, `list_subtitles`, `update_subtitle`, `add_subtitle`, `delete_subtitle`.
- *Pistas y clips*: `add_track`, `update_track`, `delete_track`, `add_clip`, `update_clip`, `split_clip`, `delete_clip`.
- *Exportación*: `list_export_presets`, `export_project`, `get_export_status`.

**Solo si el servicio está configurado**: `whisper_transcribe` (Whisper), `tts_generate` y `tts_from_subtitles` (TTS), `musicgen_generate` (música).

> La subida de archivos de **varios GB** no va por MCP (los parámetros son JSON); para eso está la [subida reanudable](#subida-de-medios) (`/api/uploads` o `scripts/montixy-upload.sh`) con token Bearer.

## Notas de rendimiento (i3 / 8 GB)
- Un único cerrojo exclusivo para trabajos pesados de ffmpeg: **exportación > proxy**, nunca dos procesos a la vez.
- Subida streaming a disco con `busboy`: archivos de varios GB no llenan la RAM.
- Los vídeos largos/grandes generan automáticamente un proxy ≤854 px, ~600 kbps y GOP de 0,5 s para el visor; la exportación siempre usa el original. Se puede forzar/reintentar desde el botón ⚡ junto al medio.
- HTTP Range (206) para media, proxies y exportaciones.
- En `docker-compose.yml` se puede limitar CPU/RAM si hace falta añadiendo `deploy.resources.limits`.

## Limitaciones conocidas
- Los cambios de pistas/clips se guardan al soltar el ratón; los **subtítulos se autoguardan** (debounce ~0,8 s, con indicador de estado) y los metadatos con el botón Guardar.
- La cola de exportación y la de proxies están en memoria: si se reinicia el servidor durante un render, ese trabajo queda marcado como `running`.
- Whisper-local limita a 100 MB por petición; para vídeos grandes se extrae previamente un MP3 mono a 16 kHz.

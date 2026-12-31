# Roadmap · VideoEditor

Estado del proyecto en `/home/edwinspire/Desarrollo/VideoEditor`.
Actualizado: 2026-12-29.

Convención: `[x]` completado y verificado · `[~]` implementado, pendiente de validación en navegador/real · `[ ]` pendiente.

**Versionado (semver):** la versión de la app vive en `package.json` y se inyecta en build como `__APP_VERSION__` (ver `vite.config.ts` → `src/lib/version.ts`); se muestra en el **login** (etiqueta `vX.Y.Z`) y en el servidor MCP. Cada cambio/corrección **sube el número según su impacto**: corrección = *patch* (0.1.X), función nueva = *minor* (0.X.0), cambio rompedor = *major* (X.0.0).

---

## 1. Objetivo y arquitectura

- [x] PWA instalable en escritorio (SvelteKit 3 + Svelte 5 runes + TypeScript + `adapter-node`).
- [x] Backend Linux con `ffmpeg` / `ffprobe` existentes en el sistema; `Dockerfile` y `docker-compose.yml` (incluye Postgres opcional).
- [x] ORM Sequelize 6: SQLite por defecto (`DATA_DIR/app.db`), PostgreSQL alternativo (`DATABASE_URL`); campos JSON con getter/setter compatibles con ambos.
- [x] i18n Español / Inglés con selector en la cabecera.
- [x] Caché offline mínima (service worker): app shell, lista de proyectos, detalle/metadatos y presets.
- [x] Autenticación: cookie httpOnly + superadmin sembrado desde `ADMIN_USER`/`ADMIN_PASSWORD`.
- [x] Permisos: solo superadmin crea usuarios y crea/revoca tokens; todos los usuarios editan todos los proyectos.
- [x] Servidor MCP remoto propio en `/mcp` (Streamable HTTP, stateless JSON) con `Authorization: Bearer <token>` o `MCP_TOKEN`.

## 2. Editor y línea de tiempo

- [x] Línea de tiempo multipista: video, audio, imagen y subtítulos; añadir pistas, mover, recortar bordes, dividir en el playhead, copiar/cortar/pegar.
- [x] Visor con sincronización al playhead, overlay de subtítulos e imágenes, barra play/pausa/seek.
- [x] Subtítulos SRT: importar archivo o pegar texto, exportar SRT, editar texto/tiempos, arrastrar bloques y bordes con snapping.
- [x] **Cambiar nombre del proyecto**: campo `name` en Metadatos y acción de renombrar en el dashboard (`PATCH /api/projects/[id]` y MCP `update_project_metadata`).
- [x] **Preview sin límite de 30 s**: eliminado `Math.min(duration, 30)` al añadir clips; duración completa del medio (verificado: clip de 45 s → exportación 45,0 s).
- [x] **Visor fiable**: `<video>` persistente, `controls` nativos como respaldo, seek solo cuando hay deriva y metadatos listos, play iniciado en gesto del usuario para evitar bloqueo de autoplay.
- [x] **Empalme entre clips consecutivos en la misma pista**: al llegar al final de un clip, el visor carga el siguiente clip de la misma pista sin bucle ni rebote del playhead (repro con portada.mp4 → video largo; reproducido con Playwright: src cambia una vez y el playhead avanza continuamente a través del cruce). El reloj del vídeo solo manda cuando el nuevo clip lleva ya avanzado, y la pausa natural del clip anterior ya no aborta la reproducción.
- [x] **Audio multipista en preview**: mezcla de audio de vídeo, música de fondo y narradores mediante elementos `<audio>` sincronizados con volumen por clip y mute por pista.
- [x] **Exportación respeta mute/hidden de pistas** y mezcla todas las pistas de audio con `amix` + `alimiter`.
- [x] **Gestión de pistas reorganizada**: menú desplegable "+ Añadir pista" en la toolbar de la línea de tiempo (video/audio/imagen/subtítulos) en vez del panel Medios; botón ⚙️ por pista abre un modal de edición (nombre, tipo, mute/hidden, eliminar); el endpoint `PATCH /api/tracks/[id]` acepta `kind`. El panel Medios solo lista archivos y el botón ＋ de cada medio abre un selector flotante de pista destino.
- [x] **Biblioteca de medios en modal**: el panel Medios se movió a un modal (botón "📁 Medios" en la cabecera) para que el visor ocupe todo el ancho del editor. Los SRT se importan con un botón ⇩ dedicado (con feedback "N subtítulos importados") en vez de aparecer como clips; el resto de medios sigue con ＋ y selector de pista destino.
- [x] **Picker de pista destino sin truncar**: el menú de "Añadir a pista" se recortaba porque quedaba dentro de `.media-list` (`overflow-y:auto`). Ahora se pinta con `position: fixed` (z-index alto, fuera del contenedor con scroll), se voltea hacia arriba cerca del borde inferior, y se cierra al hacer scroll/redimensionar/clic fuera. Evidenciado y verificado con Playwright (antes 75/373 px visibles; ahora 373/373).
- [x] **Secciones colapsables**: la línea de tiempo (▾/▸ en su toolbar) y la tarjeta de subtítulos (▾/▸ junto al título) se pueden ocultar/mostrar a demanda; la preferencia persiste en `localStorage` (`ve_timeline_collapsed`, `ve_subtitles_collapsed`).
- [ ] Keyframes/miniaturas de clips en la línea de tiempo (strip de frames con ffmpeg).
- [ ] Ajustes de posición/escala/opacidad por clip en el visor y transforms animados (zoom/pan).
- [ ] Editor de texto/generador de títulos y transiciones entre clips.
- [x] Undo/redo por snapshots (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z) con endpoint `restore` que recrea el contenido remapeando ids.
- [x] Atajos de teclado en el editor: Espacio (play/pausa), ←/→ (±1 s), J/L (±5 s), K (pausa), Supr/Backspace (borrar clip). *(I/O pendiente: aún no existe la función marcar in/out.)*
- [x] Guardado automático (debounce 800 ms) de subtítulos con indicador de estado (Guardando…/✓ Guardado/Error). Clips y pistas ya persisten al instante en cada mutación.

## 3. Subtítulos

- [x] Parser/generador SRT robusto (`$lib/srt.ts`), edición y arrastre.
- [x] **Iluminar el subtítulo activo** en la línea de tiempo y en la lista de edición según `currentMs`; clic en cualquier cue hace seek; auto-scroll del cue activo durante la reproducción.
- [x] **Audio desde subtítulos (TTS)**: botón en la sección Subtítulos (solo si el servicio TTS está habilitado) que genera **un único audio** con cada frase sonando en su `startMs` (silencio entre frases según los timestamps). Si una locución dura más que su hueco `[inicio, fin]`, se **acelera con `atempo` para encajar** y se muestra la **lista de subtítulos ajustados** (con la velocidad aplicada) para revisarlos y editarlos. Barra de progreso real (frase *i* de *N*) vía trabajo en segundo plano + polling. Al terminar: previsualización, **Descargar** y **Agregar a medios**, con nombre de archivo `yyyyMMdd_HHmmss`. Endpoint `POST/GET /api/projects/[id]/tts`.
- [ ] Transcripción asistida con Whisper directamente a la línea de subtítulos (importar segmentos con timestamps desde el visor de IA).
- [ ] Traducción / estilos de subtítulos (posición, fuente, contorno) configurables.

## 4. Metadatos YouTube Studio y exportación

- [x] Título, descripción, etiquetas, miniatura uploading o generada con ffmpeg en el instante elegido.
- [x] Presets: MP4 H.264/AAC 480p/720p/1080p/1440p/4K, WebM VP9/Opus 720p/1080p, M4A, MP3; subtítulos quemados con libass; cola de 1 trabajo; descarga directa.
- [x] Streaming HTTP Range para media y exportaciones (`fileStream.ts`).
- [ ] Progreso por WebSocket/SSE en lugar de polling.
- [ ] Persistencia de la cola de exportación en BD (reanudación tras reinicio).
- [ ] Límite configurable de RAM/CPU por trabajo ffmpeg y preset "Bajo consumo" explícito.

## 5. Rendimiento del preview y archivos grandes (>1 h / varios GB)

- [x] **Subida streaming multipart a disco** (`busboy`) sin bufferizar el archivo completo en RAM (verificado: 1,6 GB en 5 s, pico RSS del servidor ~166 MB).
- [x] **Proxies de preview**: generación en segundo plano de un MP4 ligero (≤854 px, ultrafast, ~700 kbps máx., GOP 0,5 s, faststart) con 2 hilos; el visor usa el proxy y la exportación usa siempre el original.
- [x] Cola de trabajos pesados con prioridad: exportación > proxy, nunca dos ffmpeg pesados a la vez en el mismo proceso (equipo i3 / 8 GB).
- [x] Migración idempotente de columnas `proxy_path`/`proxy_status`/`preview_path` en SQLite/Postgres (aplicada a `data/app.db`).
- [x] Miniaturas reducidas para imágenes de gran resolución en el visor.
- [ ] Caché de segmentos HLS/DASH para reproducción adaptativa en proyectos muy largos.
- [x] Indicador de progreso de subida por archivo (XHR con `upload.onprogress`, barra + % en el modal de Medios).
- [x] **Subida reanudable por fragmentos** (`/api/uploads`): sesión de subida (init) + fragmentos crudos `octet-stream` (evita el CSRF) + estado para reanudar + complete (ensambla y procesa como medio con dedup/sonda/miniatura/proxy) + abort. Autenticada por cookie o token Bearer. Script cliente `scripts/montixy-upload.sh` (reanuda entre ejecuciones vía estado en `/tmp`, con reintentos por fragmento). Pensada para intranet; **en Heroku/nube** los fragmentos en disco requerirían almacenamiento externo (S3) porque el filesystem es efímero.
- [ ] Límite de tamaño configurable y aviso antes de subir archivos > umbral.

## 6. Servicios de IA (bajo demanda) y adaptadores reales

Los tres contenedores ya están en ejecución en esta máquina:

| Servicio | Contenedor | URL | API |
|---|---|---|---|
| whisper-local | `ollama_whisper` (`edwinspire/whisper-local:latest`, v1.1.0) | `http://127.0.0.1:8080` | `POST /v1/audio/transcriptions` (multipart `file`, `response_format=verbose_json` → `segments[{start,end,text}]`, `language`, `model`, cabecera `X-API-Key` opcional) |
| supertonic-tts | `ollama_tts` (`edwinspire/supertonic-tts`, v1.3.1) | `http://127.0.0.1:8001` | `POST /v1/tts` JSON `{text, voice: F1–F5/M1–M5, lang, speed, response_format:"wav"}` → WAV crudo; `GET /v1/styles`; alias `/v1/audio/speech` |
| stable-audio-3 | `stable-audio-3` (`edwinspire/stable-audio-3-cpu:latest`) | `http://127.0.0.1:8002` | `POST /v1/generate` JSON `{prompt, model:"sm-music", seconds:1–120, seed, steps, cfg}` → WAV; o `POST /v1/jobs` + `GET /v1/jobs/{id}` + `GET /v1/jobs/{id}/audio` (recomendado por duración); `SA3_API_TOKEN` opcional |

- [x] **Activación bajo demanda**: los servicios se habilitan por `.env` (`WHISPER_URL`, `TTS_URL`, `MUSICGEN_URL`) **o** desde el GUI `/settings` (guardado en BD `ServiceConfig`, que sobrescribe `.env`). Si están desactivados, no aparecen en la UI ni como herramientas MCP.
- [x] **Configuración desde GUI**: URL, activado, y `options` (voice/idioma/modelo/token/apiKey/velocidad/duración).
- [x] **Adaptador Whisper**: `verbose_json` → `segments` → SRT importable; reducción previa a mono 16 kHz si el archivo supera el límite de 100 MB del contenedor.
- [x] **Adaptador TTS**: `/v1/tts` con estilos F1–F5/M1–M5, `lang`, `speed`, WAV crudo → Media con duración sondeada.
- [x] **Adaptador Stable Audio 3**: `/v1/jobs` asíncrono con polling y descarga del WAV (evita timeouts HTTP largos), prompts en inglés, `seconds` 1–120.
- [x] **Herramientas MCP que cubren todo el editor** (25 base / 29 con servicios): CRUD completo de proyectos, pistas, clips, subtítulos y medios + exportación + servicios de IA. Se añadieron `delete_project`, `update_track`, `delete_track`, `update_clip`, `add_subtitle`, `delete_subtitle`, `tts_from_subtitles` (audio desde subtítulos, condicional al servicio TTS) y `upload_media` (sube un medio desde `path` local, `url` o `base64`, con dedup por SHA-256), de modo que un agente de IA puede controlar la totalidad del editor por MCP.
- [ ] Indicador de salud en tiempo real (`/health` de cada contenedor) en la UI de ajustes.
- [x] **Validación inline en Ajustes**: "Crear token"/"Crear usuario" con nombre o contraseña vacíos muestran el error junto al formulario (antes el error global aparecía arriba del todo y parecía que el botón no hacía nada); botón "📋 Copiar" para el token recién creado.
- [x] Selección de estilo/voz, idioma, velocidad, modelo y duración en el panel de IA del editor.
- [x] **Botón "Generar" fiable en el panel de IA**: antes el botón quedaba `disabled` en silencio mientras faltaba el campo obligatorio (medio/texto/prompt), así que al pulsarlo "no pasaba nada". Ahora el botón siempre responde: si falta el campo muestra un mensaje claro ("Escribe el texto…", "Selecciona un medio…", "Escribe un prompt…") y `call()` añade `catch` para no tragarse errores de red/JSON.
- [x] **Resultado de IA con Descargar y/o Agregar (sin autoguardar)**: TTS/música ya no se guardan automáticamente en medios; el panel muestra preview (data URL) + **⬇ Descargar** + **＋ Agregar a medios** (Whisper: **⬇ Descargar SRT** + **＋ Agregar a subtítulos**). Las herramientas MCP siguen guardando el medio (verificado: `tts_generate` MCP devuelve el objeto Media completo).
- [x] **Progreso en el panel de IA**: barra indeterminada + segundos transcurridos mientras procesa. (Los contenedores no reportan % real: stable-audio solo da `status` queued/running/done y `elapsed_seconds`; por eso es indeterminado + tiempo, no porcentaje exacto.)

## 7. Seguridad, PWA y despliegue

- [x] Auth por cookie/token, control de propiedad de proyectos/medios/clips en todos los endpoints y herramientas MCP.
- [x] PWA manifest + service worker con caché mínima offline.
- [x] Dockerización (`Dockerfile`, `docker-compose.yml`) y `.env.example`.
- [ ] HTTPS / reverse proxy (Caddy/Traefik) y `COOKIE_SECURE=true` en producción.
- [ ] Backups automatizados de `DATA_DIR` (BD + medios).
- [ ] Tests automatizados (Vitest: SRT, ffmpeg args, auth, MCP tools).

## 8. Decisiones registradas

- Proyecto único SvelteKit con `adapter-node`; `alias: { $lib: 'src/lib' }` (aviso de deprecación de SvelteKit 3 inocuo, pendiente migración a subpath imports `#lib`).
- Cola de **1 trabajo pesado** por vez (i3 / 8 GB RAM).
- La exportación siempre usa el archivo original; el proxy solo acelera el preview.
- Los servicios de IA **nunca** se activan automáticamente: requieren URL configurada en `.env` o GUI.
- Todos los usuarios autenticados tienen acceso completo de edición; solo el superadmin gestiona usuarios/tokens.

---

## Registro de avances

- **2026-12-29**: Base completa implementada y verificada (check/build, auth, SRT, MCP 18+3 herramientas, exportación MP4 H.264/AAC 3 s descargable). Inspección de los tres contenedores Docker y sus APIs reales. Detectado el video de prueba real del usuario (13:15, 1080p, 1,6 GB) y las causas del preview lento/30 s/sin audio.
- **2026-12-29/30**: Corrección integral: subida streaming busboy (1,6 GB en 5 s, RSS ~166 MB), proxies en segundo plano + cerrojo exclusivo de ffmpeg, migración de columnas, visor persistente con reloj de vídeo y audio multipista, duración completa sin clamp, renombrar proyecto, pistas mute/hidden y volumen por clip, subtítulo activo resaltado + seek, adaptadores reales de Whisper/TTS/Stable Audio 3 en API y MCP, GUI con parámetros de servicios. Verificado end-to-end: 45 s sin clamp, exportación 45,0 s H.264/AAC, Range 206 en media/proxies/exportaciones, proxy `ready`, TTS→Whisper→SRT exacto, Stable Audio 3 `/v1/jobs`, MCP 21 herramientas y `npm run check` / `npm run build` sin errores.
- **2026-12-29/30 (bug fix)**: Seguimiento del bucle al cruce de clips en la misma pista (`portada.mp4` → `20261226_144648.mp4`). El playhead se congela en 2.0 s; ahora el visor solo usa el reloj del vídeo cuando el nuevo clip lleva avanzado >0.2 s, evita retroceso y no mata la reproducción al terminar naturalmente el clip anterior. E2E Playwright confirmado sin loop.
- **2026-12-30 (UI/UX + MCP)**: Reorganización de la gestión de pistas: menú "+ Añadir pista" en la toolbar de la línea de tiempo (4 tipos), modal de edición por pista (nombre/tipo/mute/hidden/eliminar, `PATCH /api/tracks/[id]` ampliado con `kind`), selector flotante de pista destino en el botón ＋ del panel Medios, y descripción ampliada de las 21 herramientas MCP con `.describe()` en todos los campos de entrada para agentes de IA. `npm run check` y `npm run build` sin errores.
- **2026-12-30 (UI/UX)**: Biblioteca de medios movida a modal (botón "📁 Medios" en la cabecera) para dar todo el ancho del editor al visor; los SRT se importan con botón ⇩ dedicado y feedback de cantidad de cues; `npm run check` y `npm run build` sin errores.
- **2026-12-30 (UI/UX)**: Secciones colapsables: línea de tiempo y subtítulos se ocultan/muestran con ▾/▸ y la preferencia persiste en localStorage; `npm run check` y `npm run build` sin errores.
- **2026-12-30 (Ajustes)**: Diagnóstico de "Crear token no hace nada": el endpoint POST /api/tokens funciona (201 + token; verificado también con Bearer contra /mcp tools/list). El problema era UX: con el nombre vacío el error salía arriba del todo. Añadida validación inline junto a los formularios de usuario/token y botón Copiar. Documentado que los servicios de IA se configuran en .env (WHISPER_URL/TTS_URL/MUSICGEN_URL) y el GUI /settings sobrescribe con BD (fuente BD/.env/sin configurar).
- **2026-12-30 (visor + timelines)**: Zoom unificado en porcentaje 10–200 % (etiqueta visible, independiente pistas/subtítulos, anclado al playhead para que no haga "scroll"); duración del proyecto derivada de los clips reales (ya no usa el `project.duration` obsoleto) + recálculo y persistencia en servidor al crear/mover/borrar/dividir clips (`recalcProjectDuration`); barra de progreso con avance monótono por reloj de pared y corrección puntual del reloj del vídeo (sin saltos hacia atrás, 1,00× tiempo real). Verificado con Playwright + API.
- **2026-12-30 (IA)**: Fix del botón "Generar" del panel de IA que "no hacía nada": los botón estaba `disabled` en silencio mientras faltaba el campo obligatorio. Ahora valida y muestra mensaje claro, y `call()` añade `catch`. Diagnóstico descartó fallo de backend (TTS generó 201 vía curl y navegador). Limpiados artefactos de prueba y corregida la duración obsoleta de OBS2 en BD (1191,96 → 790,8).
- **2026-12-30 (PWA/service worker)**: Corregido `TypeError: Failed to execute 'clone' on 'Response': Response body is already used` en `static/sw.js`. El `res.clone()` se llamaba dentro del `.then()` asíncrono de `caches.open()`, lo que ocurría después de que la página ya hubiera leído el cuerpo (`res.json()`); ahora se clona de forma síncrona (`cacheResponse`) antes de devolver la respuesta. Subida la caché a `videoeditor-v2`. Verificado con Playwright: SW `activated`, la caché ya contiene `/api/projects` y `/api/presets` (antes no se guardaban), TTS genera sin errores de consola.
- **2026-12-30 (IA + UI)**: (1) Panel de IA rediseñado: TTS/música/Whisper ya no autoguardan; el resultado se muestra con preview y botones **Descargar** y **Agregar a medios/subtítulos** (la API web devuelve data URL con `embed:true`; MCP sigue guardando el medio). (2) Barra de progreso indeterminada + segundos transcurridos (los contenedores no dan % real). (3) Fix del picker "Añadir a pista" truncado por el `overflow` de `.media-list`: ahora `position:fixed` con volteo y cierre automático. Todo verificado con Playwright (TTS no autoguarda 16→16, al agregar 16→17; Whisper muestra Descargar SRT + Agregar; picker 373/373 px visible). `npm run check`/`build` sin errores.
- **2026-12-30 (historial + autoguardado + atajos)**: (1) **Undo/redo** por snapshots del contenido editable con tope de 50 pasos; se persiste vía un nuevo endpoint `POST /api/projects/[id]/restore` que borra y recrea pistas/clips/subtítulos remapeando los `trackId`, y el cliente recarga con `load()`. Captura antes de cada mutación (añadir/borrar/dividir/pegar clip, crear/borrar/editar pista, importar SRT, editar tiempos/texto de cues). El arrastre de clips, mute/hidden y volumen usan un mecanismo diferido (`editStart/editCommit/editCancel`) que solo crea un paso si hubo cambio real (evita pasos vacíos al clicar para seleccionar). (2) **Atajos de teclado** en la pestaña editor: Espacio (play/pausa), ←/→ (±1 s), J/L (±5 s), K (pausa), Supr/Backspace (borrar clip), Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z (deshacer/rehacer); con guardas para no interferir al escribir en inputs/textareas ni con modales abiertos. (3) **Autoguardado** de subtítulos con debounce de 800 ms y comparación contra el último estado persistido (`lastSavedKey`) para no entrar en bucle con la respuesta del PUT; indicador de estado junto al título (Guardando…/✓ Guardado/Error). Verificado con Playwright: editar un cue autoguarda sin pulsar Guardar, Ctrl+Z revierte y Ctrl+Y reaplica, sin errores de consola. `npm run check`/`build` sin errores.
- **2026-12-31 (fix logout/SW)**: Corregido que tras cerrar sesión, al ir a `/` se viera el estado autenticado (pestaña Proyectos, Usuarios/Servicios de IA y botón "Cerrar sesión"). Causa: el service worker metía `/` en `SHELL` y lo servía **cache-first**, así que devolvía el HTML SSR con el usuario incrustado aunque la cookie ya hubiera expirado (el servidor sí redirigía a `/login`, pero el SW interceptaba antes). Arreglos: (1) `/` sale de `SHELL` — las páginas autenticadas se sirven siempre por red y solo se precachean assets públicos; (2) versión de caché `videoeditor-v2`→`v3` para purgar la copia vieja en navegadores ya afectados; (3) el logout purga `caches` del SW para no dejar contenidos ni datos de `/api/projects` cacheados. Verificado con Playwright: tras logout, `/` redirige a `/login` sin botón de sesión, sin usuario y sin la pestaña de servicios.
- **2026-12-31 (audio desde subtítulos + versionado)**: (1) **Audio TTS desde subtítulos**: botón 🔊 en la sección Subtítulos (solo si el servicio TTS está habilitado) que genera **un único audio** con cada frase sonando en su `startMs` (silencio entre frases según los timestamps). Si una locución dura más que su hueco `[inicio, fin]`, se **acelera con `atempo` para encajar** y se muestra la **lista de subtítulos que se ajustaron** (con la velocidad aplicada) para que el usuario los revise y edite. **Barra de progreso real** (frase *i* de *N*) mediante trabajo en segundo plano + polling (`POST`/`GET /api/projects/[id]/tts`, registro de trabajos en memoria con poda). Al terminar: previsualización, **Descargar** y **Agregar a medios**, con nombre de archivo `subtitulos_yyyyMMdd_HHmmss.mp3`. (2) **Versionado semver de la app**: la versión vive en `package.json` y se inyecta en build (`__APP_VERSION__` → `src/lib/version.ts`); etiqueta `vX.Y.Z` en el **login** y en el servidor MCP. Se sube según el impacto del cambio (corrección=patch, función=minor, rompedor=major). Esta entrega = 0.1.0 → **0.2.0** (función nueva). Verificado con Playwright + API contra el TTS real (supertonic): audio MP3 de 9 s válido, la frase larga se aceleró 2,23× y quedó listada, y "Agregar a medios" guardó el archivo con el nombre con fecha. `npm run check`/`build` sin errores.
- **2026-12-31 (modal TTS + MCP completo)**: (1) **Generar audio con modal de parámetros**: el botón 🔊 de Subtítulos ahora abre un **modal** (voz F1–F5/M1–M5, idioma, velocidad); al pulsar **Aceptar** el botón se desactiva y muestra **"Generando… X%"** con el porcentaje real de avance (frases procesadas / total), **sin barra de progreso**; al terminar vuelve a su estado inicial y muestra el resultado (preview, descargar, agregar a medios y lista de subtítulos ajustados). (2) **El MCP cubre todo el editor**: nuevas herramientas `delete_project`, `update_track`, `delete_track`, `update_clip`, `add_subtitle`, `delete_subtitle` y **`tts_from_subtitles`** (genera el audio desde los subtítulos del proyecto y lo guarda como medio), para que un agente de IA controle la totalidad del editor. Verificado con Playwright (modal → botón "Generando… 0%→50%" → resultado con ajustes) y contra el MCP real (`tools/list` = 28 herramientas; `tts_from_subtitles` creó un medio de 9 s con 1 ajuste; `add_subtitle`/`delete_subtitle`/`update_track` correctos). Versión 0.2.0 → **0.3.0**. `npm run check`/`build` sin errores.
- **2026-12-31 (upload_media MCP)**: Nueva herramienta MCP **`upload_media`** para que un agente de IA suba archivos de medios al servidor. Acepta una única fuente: **`path`** (ruta local en el filesystem del servidor —para archivos ya en disco—), **`url`** (descarga http/https en streaming) o **`base64`** (contenido inline, con `filename`). Guarda el medio con la misma lógica que la subida web: dedup por SHA-256 (si ya existe el mismo contenido devuelve `{ duplicate }` sin duplicar), sonda de duración/resolución, miniatura en video/imagen grande y proxy encolado si procede. Nuevo módulo `src/lib/server/mediaStore.ts`. Nota: en el despliegue Docker, `path` requiere que la carpeta esté montada en el contenedor (si no, usar `url`/`base64`). Verificado con las tres fuentes + dedup + validación. Versión 0.3.0 → **0.4.0**. `npm run check`/`build` sin errores.
- **2026-12-31 (auth Bearer en API web + subida remota)**: Corrección en `hooks.server.ts`: el guard de rutas rechazaría toda petición `/api/...` sin **cookie** antes de que `requireApiUser` pudiera usar su fallback Bearer, así que los **tokens de API no funcionaban para la API web** (solo en `/mcp`, que es pública y se auto-autentica). Ahora el hook resuelve el usuario por cookie **o** `Authorization: Bearer <token>`. Con esto, un cliente remoto (p. ej. OpenCode en otra máquina) puede usar la **subida streaming multipart** `POST /api/media` con un token de API para archivos grandes (la subida web ya maneja GB con ~166 MB de RAM). Requiere cabecera `Origin` coincidente (protección CSRF de SvelteKit sobre `multipart/form-data`). Verificado: GET y multipart con Bearer+Origin → 200; cookie/login intactos. Pendiente para producción por internet: **proxy inverso con HTTPS** y **subida reanudable (chunked/tus)** para archivos de varios GB. Versión 0.4.0 → **0.4.1**.
- **2026-12-31 (subida reanudable)**: Nueva API de **subida reanudable por fragmentos** bajo `/api/uploads`: `POST /api/uploads` (inicia sesión → `uploadId`/`chunkSize`/`chunkCount`), `PUT /api/uploads/[id]/chunks/[index]` (fragmento crudo, `octet-stream` → no dispara el CSRF de SvelteKit), `GET /api/uploads/[id]` (estado/fragmentos recibidos para reanudar), `POST /api/uploads/[id]/complete` (valida, ensambla y crea el medio reutilizando `finalizeMedia`: dedup SHA-256, sonda, miniatura, proxy) y `DELETE /api/uploads/[id]` (abortar). Nuevo módulo `src/lib/server/uploadSessions.ts` (fragmentos en `<tmpDir>/uploads/<id>`, escritura atómica `.part`→rename, poda de sesiones >24 h). Script cliente **`scripts/montixy-upload.sh`**: parte el archivo con `dd`, sube fragmento a fragmento con reintentos, **reanuda entre ejecuciones** (estado en `/tmp`) y completa. Autenticación por cookie o token Bearer. Verificado: integridad SHA-256 del ensamblado == original; subida parcial → `complete` rechaza listando faltantes → reanuda → completa; reanudación del script entre ejecuciones. Pensado para **intranet**; en Heroku/nube los fragmentos en disco requerirían S3 (filesystem efímero). Versión 0.4.1 → **0.5.0**. `npm run check`/`build` sin errores.

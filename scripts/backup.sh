#!/usr/bin/env bash
#
# Copia COMPLETA de DATA_DIR de Montixy (base de datos + medios) con rotación.
# Complementa al backup automático de la BD que hace la app (cada BACKUP_INTERVAL_HOURS).
#
# La BD se copia de forma consistente con `sqlite3 .backup` (online, sin bloquear la app).
# Si `sqlite3` no está disponible, se copia el archivo con un aviso (mejor con la app parada).
# Los proxies/exports/tmp son regenerables y NO se incluyen (ahorra disco); sí la BD, media y thumbs.
#
# Uso (cron o manual):
#   DATA_DIR=/home/edwinspire/Videos/video_editor \
#   BACKUP_DEST=/ruta/a/copias \
#     bash scripts/backup.sh
#
#   # Ejemplo cron (domingos a las 3:00):
#   # 0 3 * * 0 DATA_DIR=/home/edwinspire/Videos/video_editor BACKUP_DEST=/backup/montixy bash /ruta/repo/scripts/backup.sh >> /var/log/montixy-backup.log 2>&1
#
set -uo pipefail

SRC="${DATA_DIR:?Define DATA_DIR (dir de datos de Montixy, p. ej. /home/edwinspire/Videos/video_editor)}"
DEST="${BACKUP_DEST:?Define BACKUP_DEST (destino de las copias, idealmente en otro disco)}"
KEEP="${BACKUP_KEEP_FULL:-7}"
STAMP="$(date +%Y%m%d-%H%M%S)"
OUT="$DEST/full-$STAMP"

[ -d "$SRC" ] || { echo "No existe DATA_DIR: $SRC" >&2; exit 1; }
mkdir -p "$OUT"
echo "Copiando $SRC -> $OUT"

# 1) Base de datos (consistente en línea).
if [ -f "$SRC/app.db" ]; then
  if command -v sqlite3 >/dev/null 2>&1; then
    sqlite3 "$SRC/app.db" ".backup '$OUT/app.db'" && echo "  ✔ BD (sqlite3 .backup): app.db"
  else
    echo "  AVISO: sqlite3 no disponible; copio app.db a secas (consiste mejor con la app parada)." >&2
    cp "$SRC/app.db" "$OUT/app.db"
    for x in -wal -shm; do [ -f "$SRC/app.db$x" ] && cp "$SRC/app.db$x" "$OUT/app.db$x"; done
    echo "  ✔ BD (copia simple): app.db"
  fi
else
  echo "  AVISO: no hay app.db en $SRC (¿PostgreSQL? usa pg_dump)." >&2
fi

# 2) Medios y miniaturas (contenido del usuario; los proxies/exports son regenerables).
copy_dir() {
  local d="$1"
  [ -d "$SRC/$d" ] || return 0
  if command -v rsync >/dev/null 2>&1; then
    rsync -a "$SRC/$d/" "$OUT/$d/" && echo "  ✔ $d/"
  else
    cp -a "$SRC/$d" "$OUT/$d" && echo "  ✔ $d/ (cp)"
  fi
}
copy_dir media
copy_dir thumbs

# 3) Rotación: conserva las KEEP copias completas más recientes.
cd "$DEST"
ls -1dt full-* 2>/dev/null | tail -n +$((KEEP + 1)) | while IFS= read -r old; do
  [ -n "$old" ] && rm -rf -- "$old" && echo "  (rotación) borrada copia antigua: $old"
done

echo "✔ Copia completa en: $OUT"
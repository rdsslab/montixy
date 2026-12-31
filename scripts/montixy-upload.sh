#!/usr/bin/env bash
#
# Subida REANUDABLE de un archivo de medios a Montixy (por fragmentos).
#
# Uso:
#   MONTIXY_URL=http://servidor:3000 MONTIXY_TOKEN=<token> \
#     scripts/montixy-upload.sh /ruta/al/video.mp4
#
# - El token se crea en Montixy → Ajustes → Tokens (superadmin).
# - Subida fragmentada + reanudable: si se corta, vuelve a ejecutar el mismo comando y
#   continúa desde el último fragmento recibido (guarda el estado en /tmp).
# - Autenticación por token (Bearer). Los fragmentos viajan como octet-stream (evita el CSRF).
#
set -u

URL="${MONTIXY_URL:?Define MONTIXY_URL (p. ej. http://192.168.1.50:3000)}"
TOKEN="${MONTIXY_TOKEN:?Define MONTIXY_TOKEN (créalo en Ajustes → Tokens)}"
FILE="${1:?Uso: montixy-upload.sh <archivo>}"
URL="${URL%/}"

[ -f "$FILE" ] || { echo "No existe el archivo: $FILE" >&2; exit 1; }

# tamaño y nombre (portable GNU/BSD)
SIZE=$(stat -c%s "$FILE" 2>/dev/null || stat -f%z "$FILE")
NAME=$(basename "$FILE")
MIME=$(file --brief --mime-type "$FILE" 2>/dev/null || echo application/octet-stream)

json() { python3 -c "import sys,json;print(json.load(sys.stdin)$1)"; }

# estado para reanudar entre ejecuciones (clave = url|nombre|tamaño)
KEY=$(printf '%s|%s|%s' "$URL" "$NAME" "$SIZE" | md5sum | cut -d' ' -f1)
STATE="/tmp/montixy-upload-$KEY.json"
AUTH=(-H "Authorization: Bearer $TOKEN")

UPLOAD_ID=""
if [ -f "$STATE" ]; then
  UPLOAD_ID=$(json "['uploadId']" < "$STATE" 2>/dev/null || echo "")
  if [ -n "$UPLOAD_ID" ] && ! curl -s "${AUTH[@]}" "$URL/api/uploads/$UPLOAD_ID" | grep -q '"uploadId"'; then
    UPLOAD_ID=""
  fi
fi

if [ -z "$UPLOAD_ID" ]; then
  INIT=$(curl -s "${AUTH[@]}" -H "Content-Type: application/json" -X POST "$URL/api/uploads" \
    -d "{\"filename\":\"$NAME\",\"size\":$SIZE,\"mimeType\":\"$MIME\"}")
  UPLOAD_ID=$(echo "$INIT" | json "['uploadId']") || { echo "Error al iniciar la subida: $INIT" >&2; exit 1; }
  CHUNK_SIZE=$(echo "$INIT" | json "['chunkSize']")
  CHUNK_COUNT=$(echo "$INIT" | json "['chunkCount']")
  printf '{"uploadId":"%s","chunkSize":%s}' "$UPLOAD_ID" "$CHUNK_SIZE" > "$STATE"
  echo "Nueva subida $UPLOAD_ID · $CHUNK_COUNT fragmentos de $CHUNK_SIZE bytes"
else
  CHUNK_SIZE=$(json "['chunkSize']" < "$STATE")
  CHUNK_COUNT=$(( (SIZE + CHUNK_SIZE - 1) / CHUNK_SIZE ))
  echo "Reanudando subida $UPLOAD_ID"
fi

RECEIVED=$(curl -s "${AUTH[@]}" "$URL/api/uploads/$UPLOAD_ID" | json "['received']" | tr -d '[]' | tr ',' ' ')

TMPD=$(mktemp -d)
trap 'rm -rf "$TMPD"' EXIT

i=0
while [ "$i" -lt "$CHUNK_COUNT" ]; do
  case " $RECEIVED " in *" $i "*) : ;; # ya recibido, saltar
  *)
    CHUNK="$TMPD/c$i"
    dd if="$FILE" of="$CHUNK" bs="$CHUNK_SIZE" skip="$i" count=1 2>/dev/null
    ok=0
    for attempt in 1 2 3 4 5; do
      CODE=$(curl -s -o /dev/null -w "%{http_code}" "${AUTH[@]}" \
        -H "Content-Type: application/octet-stream" -X PUT --data-binary @"$CHUNK" \
        "$URL/api/uploads/$UPLOAD_ID/chunks/$i")
      [ "$CODE" = "200" ] && { ok=1; break; }
      echo "  fragmento $i: HTTP $CODE · reintento $attempt/5…" >&2
      sleep $((attempt * 2))
    done
    [ "$ok" = "1" ] || { echo "No se pudo subir el fragmento $i" >&2; exit 1; }
    rm -f "$CHUNK"
    echo "  fragmento $((i + 1))/$CHUNK_COUNT subido"
    ;;
  esac
  i=$((i + 1))
done

RESULT=$(curl -s "${AUTH[@]}" -H "Content-Type: application/json" -X POST "$URL/api/uploads/$UPLOAD_ID/complete")
echo "$RESULT"
if echo "$RESULT" | grep -q '"media"\|"duplicate"'; then
  rm -f "$STATE"
  echo "✔ Subida completada."
else
  echo "Error al completar (¿faltan fragmentos?). Reejecuta para reanudar." >&2
  exit 1
fi
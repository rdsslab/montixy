# trixie (Debian 13, GLIBC 2.41) en vez de bookworm (GLIBC 2.36): el binario
# precompilado de sqlite3 requiere GLIBC_2.38 y en bookworm no carga (ERR_DLOPEN_FAILED).
FROM node:22-trixie-slim

# ffprobe NO es un paquete aparte en Debian: viene incluido con ffmpeg.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg ca-certificates python3 make g++ \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

ENV NODE_ENV=production
ENV PORT=3000
ENV HOST=0.0.0.0
ENV DATA_DIR=/app/data
ENV BODY_SIZE_LIMIT=Infinity
EXPOSE 3000

RUN mkdir -p /app/data
VOLUME ["/app/data"]
CMD ["node", "build"]

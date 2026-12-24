# Stage 1: build the standalone Next.js server payload
FROM node:22-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build && node scripts/build-server.mjs

# Stage 2: minimal runtime with Chromium for rendering/capture
FROM node:22-bookworm-slim AS runner

WORKDIR /app

RUN apt-get update \
	&& apt-get install -y --no-install-recommends \
		chromium \
		fonts-liberation \
		fonts-dejavu-core \
		ca-certificates \
	&& rm -rf /var/lib/apt/lists/*

RUN mkdir -p /data && chown -R node:node /data

COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder /app/docker-entrypoint.sh /app/docker-entrypoint.sh
RUN sed -i 's/\r$//' /app/docker-entrypoint.sh && chmod +x /app/docker-entrypoint.sh

ENV NODE_ENV=production \
	NEXT_TELEMETRY_DISABLED=1 \
	HOSTNAME=0.0.0.0 \
	PORT=3000 \
	LH_DATA_DIR=/data \
	LH_AUTH_FILE=/data/auth.json \
	CHROME_PATH=/usr/bin/chromium

EXPOSE 3000

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["node", "server.js"]

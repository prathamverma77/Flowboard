# ---- Stage 1: Build static React bundle ----
FROM oven/bun:1.4 AS builder
WORKDIR /app

COPY package.json bun.lock ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/websockets/package.json ./apps/websockets/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json
COPY packages/db/package.json ./packages/db/package.json

RUN bun install --frozen-lockfile

COPY apps/frontend ./apps/frontend

# Build-time Vite variables (baked into JS bundle)
ARG VITE_API_URL=http://localhost:3001
ARG VITE_WS_URL=ws://localhost:3002
ARG VITE_GOOGLE_CLIENT_ID=""

ENV VITE_API_URL=$VITE_API_URL
ENV VITE_WS_URL=$VITE_WS_URL
ENV VITE_GOOGLE_CLIENT_ID=$VITE_GOOGLE_CLIENT_ID

RUN bun --cwd apps/frontend run build

# ---- Stage 2: Serve static files via tiny Nginx image ----
FROM nginx:1.27-alpine AS runner

# Remove default Nginx site config and add our SPA config
RUN rm /etc/nginx/conf.d/default.conf
COPY apps/frontend/nginx.conf /etc/nginx/conf.d/default.conf

# Copy only the compiled dist/ folder from Stage 1
COPY --from=builder /app/apps/frontend/dist /usr/share/nginx/html

EXPOSE 80

CMD ["nginx", "-g", "daemon off;"]

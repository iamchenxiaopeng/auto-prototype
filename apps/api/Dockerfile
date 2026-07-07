FROM node:20-bookworm AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci

COPY . .

RUN npm run build -w apps/api
RUN npm run build -w apps/web

FROM node:20-bookworm-slim

WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/web/dist ./apps/web/dist
COPY --from=builder /app/apps/api/.env.example ./apps/api/.env.example
COPY --from=builder /app/package.json ./package.json

RUN mkdir -p /app/data

USER node

EXPOSE 4100

CMD ["node", "apps/api/dist/index.js"]
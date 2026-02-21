# Repository Structure & Docker Compose — DeckForge

---

## 1. Monorepo Directory Layout (Turborepo + pnpm)

```
deckforge/
├── .github/
│   └── workflows/
│       └── ci.yml                    # GitHub Actions CI pipeline
├── .vscode/
│   └── settings.json                 # Shared VS Code settings
├── apps/
│   └── web/                          # Next.js 14 frontend (App Router)
│       ├── app/                      # App Router pages
│       │   ├── layout.tsx
│       │   ├── page.tsx              # Dashboard
│       │   ├── (auth)/
│       │   │   ├── login/page.tsx
│       │   │   └── register/page.tsx
│       │   ├── documents/
│       │   │   ├── page.tsx          # Document list
│       │   │   └── [id]/
│       │   │       ├── page.tsx      # Document editor
│       │   │       └── present/page.tsx
│       │   ├── templates/
│       │   │   ├── page.tsx
│       │   │   └── [id]/page.tsx
│       │   ├── data-sources/
│       │   │   ├── page.tsx
│       │   │   └── [id]/page.tsx
│       │   └── workflows/
│       │       ├── page.tsx
│       │       └── [id]/page.tsx
│       ├── components/
│       │   ├── blocks/               # CDM block renderers
│       │   │   ├── BlockRenderer.tsx
│       │   │   ├── TextBlock.tsx
│       │   │   ├── BulletsBlock.tsx
│       │   │   ├── TableBlock.tsx
│       │   │   ├── KpiBlock.tsx
│       │   │   ├── ChartBlock.tsx
│       │   │   ├── ImageBlock.tsx
│       │   │   └── CalloutBlock.tsx
│       │   ├── editor/               # Slide editor components
│       │   │   ├── SlideCanvas.tsx
│       │   │   ├── SlidePanel.tsx
│       │   │   ├── BlockToolbar.tsx
│       │   │   └── SpeakerNotesEditor.tsx
│       │   ├── layout/               # App shell
│       │   │   ├── Sidebar.tsx
│       │   │   ├── Header.tsx
│       │   │   └── ThemeProvider.tsx
│       │   └── ui/                   # Generic UI primitives
│       │       ├── Button.tsx
│       │       ├── Input.tsx
│       │       ├── Modal.tsx
│       │       └── Toast.tsx
│       ├── lib/
│       │   ├── api.ts                # API client (fetch wrapper)
│       │   └── hooks/                # React hooks
│       ├── public/
│       ├── next.config.js
│       ├── tsconfig.json
│       └── package.json
├── services/
│   ├── api/                          # Fastify REST API
│   │   ├── src/
│   │   │   ├── index.ts              # Entrypoint
│   │   │   ├── app.ts                # Fastify app factory
│   │   │   ├── routes/
│   │   │   │   ├── auth.ts
│   │   │   │   ├── documents.ts
│   │   │   │   ├── templates.ts
│   │   │   │   ├── dataSources.ts
│   │   │   │   ├── ai.ts
│   │   │   │   ├── export.ts
│   │   │   │   └── workflows.ts
│   │   │   ├── middleware/
│   │   │   │   ├── auth.ts
│   │   │   │   ├── rbac.ts
│   │   │   │   ├── tenantIsolation.ts
│   │   │   │   ├── rateLimiter.ts
│   │   │   │   └── correlationId.ts
│   │   │   ├── connectors/
│   │   │   │   ├── DataConnector.ts
│   │   │   │   ├── PostgresConnector.ts
│   │   │   │   ├── GoogleSheetsConnector.ts
│   │   │   │   └── ConnectorFactory.ts
│   │   │   ├── lib/
│   │   │   │   ├── ollamaClient.ts
│   │   │   │   ├── prompts.ts
│   │   │   │   ├── aiOutputParser.ts
│   │   │   │   ├── aiRetry.ts
│   │   │   │   ├── aiCommands.ts
│   │   │   │   ├── modelRouter.ts
│   │   │   │   ├── credentialVault.ts
│   │   │   │   ├── queryCache.ts
│   │   │   │   ├── logger.ts
│   │   │   │   └── auditLog.ts
│   │   │   └── plugins/
│   │   │       └── security.ts
│   │   ├── prisma/
│   │   │   ├── schema.prisma
│   │   │   └── migrations/
│   │   ├── tsconfig.json
│   │   ├── Dockerfile
│   │   └── package.json
│   └── worker/                       # BullMQ worker service
│       ├── src/
│       │   ├── index.ts
│       │   ├── scheduler/
│       │   │   └── CronScheduler.ts
│       │   ├── workers/
│       │   │   ├── ExecuteWorker.ts
│       │   │   ├── ExportWorker.ts
│       │   │   ├── EmailWorker.ts
│       │   │   └── DeadLetterHandler.ts
│       │   └── lib/
│       │       ├── minio.ts
│       │       └── logger.ts
│       ├── tsconfig.json
│       ├── Dockerfile
│       └── package.json
├── packages/
│   ├── cdm/                          # Canonical Document Model
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── schema.ts            # Zod schemas
│   │   │   └── types.ts             # TypeScript types
│   │   ├── tsconfig.json
│   │   └── package.json
│   ├── layout/                       # Layout engine
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   └── layoutSelector.ts
│   │   ├── tsconfig.json
│   │   └── package.json
│   ├── export/                       # Export pipeline
│   │   ├── src/
│   │   │   ├── index.ts
│   │   │   ├── pptx/
│   │   │   │   └── PptxExporter.ts
│   │   │   ├── pdf/
│   │   │   │   └── PdfExporter.ts
│   │   │   └── charts/
│   │   │       └── ChartRenderer.ts
│   │   ├── tsconfig.json
│   │   └── package.json
│   ├── eslint-config/                # Shared ESLint config
│   │   └── index.js
│   └── tsconfig/                     # Shared TypeScript configs
│       ├── base.json
│       ├── nextjs.json
│       └── node.json
├── docker/
│   ├── api.Dockerfile
│   ├── worker.Dockerfile
│   ├── web.Dockerfile
│   └── ollama-init.sh                # Script to pull models on first run
├── turbo.json                        # Turborepo pipeline config
├── pnpm-workspace.yaml
├── docker-compose.yml
├── .env.example
├── .gitignore
├── .prettierrc
├── .eslintrc.js
└── package.json                      # Root package.json
```

---

## 2. docker-compose.yml

```yaml
# docker-compose.yml
version: '3.8'

services:
  # ─── Application Services ───

  web:
    build:
      context: .
      dockerfile: docker/web.Dockerfile
    ports:
      - '3000:3000'
    environment:
      - NEXT_PUBLIC_API_URL=http://localhost:3001/api/v1
      - NEXT_PUBLIC_WS_URL=ws://localhost:3001
    depends_on:
      - api
    restart: unless-stopped

  api:
    build:
      context: .
      dockerfile: docker/api.Dockerfile
    ports:
      - '3001:3001'
    environment:
      - NODE_ENV=development
      - PORT=3001
      - DATABASE_URL=postgresql://deckforge:deckforge@postgres:5432/deckforge?schema=public
      - REDIS_HOST=redis
      - REDIS_PORT=6379
      - OLLAMA_BASE_URL=http://ollama:11434
      - MINIO_ENDPOINT=minio
      - MINIO_PORT=9000
      - MINIO_ACCESS_KEY=minioadmin
      - MINIO_SECRET_KEY=minioadmin
      - MINIO_BUCKET=deckforge
      - JWT_SECRET=dev-jwt-secret-change-in-production-32chars
      - DECKFORGE_CREDENTIAL_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
      - LOG_LEVEL=info
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
      minio:
        condition: service_started
    restart: unless-stopped

  worker:
    build:
      context: .
      dockerfile: docker/worker.Dockerfile
    environment:
      - NODE_ENV=development
      - DATABASE_URL=postgresql://deckforge:deckforge@postgres:5432/deckforge?schema=public
      - REDIS_HOST=redis
      - REDIS_PORT=6379
      - MINIO_ENDPOINT=minio
      - MINIO_PORT=9000
      - MINIO_ACCESS_KEY=minioadmin
      - MINIO_SECRET_KEY=minioadmin
      - MINIO_BUCKET=deckforge
      - SMTP_HOST=mailhog
      - SMTP_PORT=1025
      - DECKFORGE_CREDENTIAL_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
      - LOG_LEVEL=info
    depends_on:
      postgres:
        condition: service_healthy
      redis:
        condition: service_healthy
    restart: unless-stopped

  # ─── Infrastructure ───

  postgres:
    image: postgres:16-alpine
    ports:
      - '5432:5432'
    environment:
      - POSTGRES_USER=deckforge
      - POSTGRES_PASSWORD=deckforge
      - POSTGRES_DB=deckforge
    volumes:
      - postgres_data:/var/lib/postgresql/data
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U deckforge']
      interval: 5s
      timeout: 5s
      retries: 5
    restart: unless-stopped

  redis:
    image: redis:7-alpine
    ports:
      - '6379:6379'
    volumes:
      - redis_data:/data
    command: redis-server --appendonly yes --maxmemory 256mb --maxmemory-policy allkeys-lru
    healthcheck:
      test: ['CMD', 'redis-cli', 'ping']
      interval: 5s
      timeout: 5s
      retries: 5
    restart: unless-stopped

  minio:
    image: minio/minio:latest
    ports:
      - '9000:9000'
      - '9001:9001'
    environment:
      - MINIO_ROOT_USER=minioadmin
      - MINIO_ROOT_PASSWORD=minioadmin
    volumes:
      - minio_data:/data
    command: server /data --console-address ":9001"
    restart: unless-stopped

  # Create default bucket on startup
  minio-init:
    image: minio/mc:latest
    depends_on:
      - minio
    entrypoint: >
      /bin/sh -c "
      sleep 5;
      mc alias set local http://minio:9000 minioadmin minioadmin;
      mc mb local/deckforge --ignore-existing;
      mc anonymous set download local/deckforge/exports;
      exit 0;
      "

  ollama:
    image: ollama/ollama:latest
    ports:
      - '11434:11434'
    volumes:
      - ollama_data:/root/.ollama
    deploy:
      resources:
        reservations:
          memory: 4G
    restart: unless-stopped

  # Pull models on first run
  ollama-init:
    image: ollama/ollama:latest
    depends_on:
      - ollama
    entrypoint: >
      /bin/sh -c "
      sleep 10;
      ollama pull mistral;
      ollama pull llama3;
      echo 'Models pulled successfully';
      "

  mailhog:
    image: mailhog/mailhog:latest
    ports:
      - '1025:1025'   # SMTP
      - '8025:8025'   # Web UI
    restart: unless-stopped

volumes:
  postgres_data:
  redis_data:
  minio_data:
  ollama_data:
```

---

## 3. Turborepo Pipeline

```json
// turbo.json
{
  "$schema": "https://turbo.build/schema.json",
  "globalDependencies": ["**/.env.*local"],
  "pipeline": {
    "build": {
      "dependsOn": ["^build"],
      "outputs": ["dist/**", ".next/**", "!.next/cache/**"]
    },
    "lint": {
      "dependsOn": ["^build"]
    },
    "test": {
      "dependsOn": ["^build"]
    },
    "test:coverage": {
      "dependsOn": ["^build"],
      "outputs": ["coverage/**"]
    },
    "dev": {
      "cache": false,
      "persistent": true
    },
    "db:generate": {
      "cache": false
    },
    "db:migrate": {
      "cache": false
    }
  }
}
```

---

## 4. Dockerfiles

### API Dockerfile

```dockerfile
# docker/api.Dockerfile
FROM node:20-alpine AS base
RUN corepack enable pnpm

FROM base AS deps
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/api/package.json services/api/
COPY packages/cdm/package.json packages/cdm/
COPY packages/layout/package.json packages/layout/
COPY packages/export/package.json packages/export/
RUN pnpm install --frozen-lockfile

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm turbo build --filter=@deckforge/api

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/services/api/dist ./dist
COPY --from=builder /app/services/api/prisma ./prisma
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/api/package.json ./

# Install Puppeteer dependencies for PDF export
RUN apk add --no-cache \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont

ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

EXPOSE 3001
CMD ["node", "dist/index.js"]
```

### Worker Dockerfile

```dockerfile
# docker/worker.Dockerfile
FROM node:20-alpine AS base
RUN corepack enable pnpm

FROM base AS deps
WORKDIR /app
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY services/worker/package.json services/worker/
COPY packages/cdm/package.json packages/cdm/
COPY packages/export/package.json packages/export/
COPY packages/layout/package.json packages/layout/
RUN pnpm install --frozen-lockfile

FROM base AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN pnpm turbo build --filter=@deckforge/worker

FROM base AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/services/worker/dist ./dist
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/worker/package.json ./

# Same Puppeteer dependencies for PDF export
RUN apk add --no-cache chromium nss freetype harfbuzz ca-certificates ttf-freefont
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

CMD ["node", "dist/index.js"]
```

---

## 5. Environment Variables (.env.example)

```bash
# .env.example

# ─── Database ───
DATABASE_URL=postgresql://deckforge:deckforge@localhost:5432/deckforge?schema=public

# ─── Redis ───
REDIS_HOST=localhost
REDIS_PORT=6379

# ─── Ollama ───
OLLAMA_BASE_URL=http://localhost:11434
OLLAMA_TIMEOUT_MS=120000
DECKFORGE_DEFAULT_MODEL=auto

# ─── MinIO ───
MINIO_ENDPOINT=localhost
MINIO_PORT=9000
MINIO_ACCESS_KEY=minioadmin
MINIO_SECRET_KEY=minioadmin
MINIO_BUCKET=deckforge

# ─── Auth ───
JWT_SECRET=CHANGE_ME_generate_with_openssl_rand_base64_32

# ─── Credentials Encryption ───
DECKFORGE_CREDENTIAL_KEY=CHANGE_ME_generate_with_node_crypto_randomBytes_32_hex

# ─── SMTP (Mailhog in dev) ───
SMTP_HOST=localhost
SMTP_PORT=1025
SMTP_SECURE=false
SMTP_FROM="DeckForge" <noreply@deckforge.local>

# ─── CORS ───
CORS_ORIGIN=http://localhost:3000

# ─── Logging ───
LOG_LEVEL=info
```

---

*DELIVERABLE 11 COMPLETE*

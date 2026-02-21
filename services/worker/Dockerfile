FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9 --activate
WORKDIR /app

# Install dependencies (includes puppeteer deps for PDF export)
RUN apk add --no-cache chromium nss freetype freetype-dev harfbuzz ca-certificates ttf-freefont
ENV PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true

COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/cdm/package.json packages/cdm/
COPY packages/layout/package.json packages/layout/
COPY packages/export/package.json packages/export/
COPY services/worker/package.json services/worker/
RUN pnpm install --frozen-lockfile || pnpm install

# Copy source
COPY packages packages
COPY services/worker services/worker

# Build
RUN pnpm --filter @deckforge/cdm build \
    && pnpm --filter @deckforge/layout build \
    && pnpm --filter @deckforge/export build \
    && pnpm --filter @deckforge/worker build

CMD ["pnpm", "--filter", "@deckforge/worker", "start"]

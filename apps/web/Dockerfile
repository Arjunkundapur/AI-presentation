FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9 --activate
WORKDIR /app

# Install dependencies
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/cdm/package.json packages/cdm/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile || pnpm install

# Copy source
COPY packages/tsconfig packages/tsconfig
COPY packages/cdm packages/cdm
COPY apps/web apps/web

# Build
RUN pnpm --filter @deckforge/cdm build && pnpm --filter @deckforge/web build

EXPOSE 3000
CMD ["pnpm", "--filter", "@deckforge/web", "start"]

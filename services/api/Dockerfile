FROM node:20-alpine AS base
RUN corepack enable && corepack prepare pnpm@9 --activate
WORKDIR /app

# Install dependencies
COPY pnpm-workspace.yaml package.json pnpm-lock.yaml* ./
COPY packages/tsconfig/package.json packages/tsconfig/
COPY packages/cdm/package.json packages/cdm/
COPY packages/layout/package.json packages/layout/
COPY packages/export/package.json packages/export/
COPY services/api/package.json services/api/
RUN pnpm install --frozen-lockfile || pnpm install

# Copy source
COPY packages packages
COPY services/api services/api

# Build
RUN pnpm --filter @deckforge/cdm build \
    && pnpm --filter @deckforge/layout build \
    && pnpm --filter @deckforge/export build \
    && pnpm --filter @deckforge/api build

# Generate Prisma client
RUN cd services/api && npx prisma generate

EXPOSE 3001
CMD ["pnpm", "--filter", "@deckforge/api", "start"]

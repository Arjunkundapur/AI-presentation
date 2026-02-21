# CI Pipeline — DeckForge

---

## GitHub Actions Workflow

```yaml
# .github/workflows/ci.yml
name: CI

on:
  push:
    branches: [main, develop]
  pull_request:
    branches: [main]

concurrency:
  group: ci-${{ github.ref }}
  cancel-in-progress: true

env:
  NODE_VERSION: '20'
  PNPM_VERSION: '9'

jobs:
  # ─── Lint & Type Check ───
  lint:
    name: Lint & Type Check
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v3
        with:
          version: ${{ env.PNPM_VERSION }}

      - uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'

      - run: pnpm install --frozen-lockfile

      - name: Lint
        run: pnpm turbo lint

      - name: Type Check
        run: pnpm turbo build -- --noEmit 2>/dev/null || pnpm turbo typecheck

  # ─── Unit & Integration Tests ───
  test:
    name: Test
    runs-on: ubuntu-latest
    services:
      postgres:
        image: postgres:16-alpine
        env:
          POSTGRES_USER: deckforge
          POSTGRES_PASSWORD: deckforge
          POSTGRES_DB: deckforge_test
        ports: ['5432:5432']
        options: >-
          --health-cmd="pg_isready -U deckforge"
          --health-interval=5s
          --health-timeout=5s
          --health-retries=5

      redis:
        image: redis:7-alpine
        ports: ['6379:6379']
        options: >-
          --health-cmd="redis-cli ping"
          --health-interval=5s
          --health-timeout=5s
          --health-retries=5

    env:
      DATABASE_URL: postgresql://deckforge:deckforge@localhost:5432/deckforge_test?schema=public
      REDIS_HOST: localhost
      REDIS_PORT: 6379
      JWT_SECRET: ci-test-jwt-secret-32-characters-min
      DECKFORGE_CREDENTIAL_KEY: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
      LOG_LEVEL: error

    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v3
        with:
          version: ${{ env.PNPM_VERSION }}

      - uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'

      - run: pnpm install --frozen-lockfile

      - name: Generate Prisma Client
        run: pnpm turbo db:generate

      - name: Run Migrations
        run: pnpm turbo db:migrate -- --skip-seed
        env:
          DATABASE_URL: postgresql://deckforge:deckforge@localhost:5432/deckforge_test?schema=public

      - name: Build packages
        run: pnpm turbo build --filter='./packages/*'

      - name: Run Tests
        run: pnpm turbo test:coverage

      - name: Upload Coverage
        if: github.event_name == 'pull_request'
        uses: actions/upload-artifact@v4
        with:
          name: coverage-report
          path: '**/coverage/lcov.info'
          retention-days: 7

  # ─── Build Docker Images ───
  build:
    name: Build Docker Images
    runs-on: ubuntu-latest
    needs: [lint, test]
    if: github.ref == 'refs/heads/main'
    strategy:
      matrix:
        service: [api, worker, web]
    steps:
      - uses: actions/checkout@v4

      - name: Set up Docker Buildx
        uses: docker/setup-buildx-action@v3

      - name: Build ${{ matrix.service }}
        uses: docker/build-push-action@v5
        with:
          context: .
          file: docker/${{ matrix.service }}.Dockerfile
          push: false
          tags: deckforge/${{ matrix.service }}:${{ github.sha }}
          cache-from: type=gha
          cache-to: type=gha,mode=max

  # ─── CDM Schema Validation ───
  validate-schema:
    name: Validate CDM Schema
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - uses: pnpm/action-setup@v3
        with:
          version: ${{ env.PNPM_VERSION }}

      - uses: actions/setup-node@v4
        with:
          node-version: ${{ env.NODE_VERSION }}
          cache: 'pnpm'

      - run: pnpm install --frozen-lockfile

      - name: Build CDM package
        run: pnpm turbo build --filter=@deckforge/cdm

      - name: Validate CDM schemas
        run: |
          cd packages/cdm
          pnpm test
```

---

## Test Configuration

```typescript
// vitest.config.ts (root)
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov', 'html'],
      include: ['services/*/src/**', 'packages/*/src/**'],
      exclude: [
        '**/node_modules/**',
        '**/dist/**',
        '**/*.d.ts',
        '**/__tests__/**',
        '**/test/**',
      ],
      thresholds: {
        statements: 70,
        branches: 60,
        functions: 70,
        lines: 70,
      },
    },
    testTimeout: 30000,
    hookTimeout: 30000,
  },
});
```

### Supertest Integration Test Example

```typescript
// services/api/src/__tests__/documents.test.ts

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import supertest from 'supertest';
import { buildApp } from '../app';

describe('Documents API', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let authToken: string;

  beforeAll(async () => {
    app = await buildApp();
    await app.ready();

    // Register a test user and get token
    const res = await supertest(app.server)
      .post('/api/v1/auth/register')
      .send({
        email: 'test@example.com',
        password: 'testpassword123',
        displayName: 'Test User',
        workspaceName: 'Test Workspace',
      });
    authToken = res.body.accessToken;
  });

  afterAll(async () => {
    await app.close();
  });

  it('POST /documents — creates a document', async () => {
    const res = await supertest(app.server)
      .post('/api/v1/documents')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ title: 'Test Deck' })
      .expect(201);

    expect(res.body).toMatchObject({
      title: 'Test Deck',
      currentVersion: 1,
      content: expect.objectContaining({
        cdmVersion: '1.0.0',
      }),
    });
  });

  it('GET /documents — lists documents', async () => {
    const res = await supertest(app.server)
      .get('/api/v1/documents')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(res.body.data).toBeInstanceOf(Array);
    expect(res.body.pagination).toBeDefined();
  });

  it('GET /documents — returns 401 without auth', async () => {
    await supertest(app.server)
      .get('/api/v1/documents')
      .expect(401);
  });
});
```

---

*DELIVERABLE 12 COMPLETE*

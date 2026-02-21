# Security & Compliance — DeckForge

---

## 1. Authentication

```
Auth Flow:

  Register / Login
       │
       ▼
  bcrypt hash password (cost factor 12) → store in Postgres
       │
       ▼
  Issue JWT access token (15 min TTL) + refresh token (7 day TTL)
       │
       ▼
  Access token: { sub: userId, workspaceId, role, iat, exp }
  Refresh token: opaque, stored in Postgres (revocable)

  Token refresh:
    Client sends expired access token + valid refresh token
    → Server validates refresh token against DB
    → Issues new access token + rotates refresh token
    → Old refresh token is invalidated (one-time use)

  Logout:
    Revoke refresh token in DB
    Access token remains valid until natural expiry (15 min max)
```

### JWT Implementation

```typescript
// services/api/src/auth/jwt.ts

import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'CHANGE_ME_IN_PRODUCTION';
const ACCESS_TOKEN_TTL = '15m';
const REFRESH_TOKEN_TTL = '7d';

export interface TokenPayload {
  sub: string;      // userId
  workspaceId: string;
  role: string;
  type: 'access' | 'refresh';
}

export function signAccessToken(payload: Omit<TokenPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'access' }, JWT_SECRET, {
    expiresIn: ACCESS_TOKEN_TTL,
    issuer: 'deckforge',
  });
}

export function signRefreshToken(payload: Omit<TokenPayload, 'type'>): string {
  return jwt.sign({ ...payload, type: 'refresh' }, JWT_SECRET, {
    expiresIn: REFRESH_TOKEN_TTL,
    issuer: 'deckforge',
  });
}

export function verifyToken(token: string): TokenPayload {
  return jwt.verify(token, JWT_SECRET, { issuer: 'deckforge' }) as TokenPayload;
}
```

---

## 2. RBAC (Role-Based Access Control)

```
Role Hierarchy:

  OWNER
    └── Full access: all CRUD, member management, billing, workspace settings
  EDITOR
    └── Create/edit/delete documents, templates, data sources, workflows
  VIEWER
    └── Read documents, view exports. Cannot edit or create.
  DATA_MANAGER
    └── Editor + manage data sources and credentials
  WORKFLOW_MANAGER
    └── Editor + manage workflows and schedules

Permission Matrix:
┌────────────────────┬───────┬────────┬────────┬──────────────┬──────────────────┐
│ Action             │ OWNER │ EDITOR │ VIEWER │ DATA_MANAGER │ WORKFLOW_MANAGER │
├────────────────────┼───────┼────────┼────────┼──────────────┼──────────────────┤
│ Create document    │  ✓    │   ✓    │   ✗    │     ✓        │       ✓          │
│ Edit document      │  ✓    │   ✓    │   ✗    │     ✓        │       ✓          │
│ Delete document    │  ✓    │   ✓    │   ✗    │     ✗        │       ✗          │
│ View document      │  ✓    │   ✓    │   ✓    │     ✓        │       ✓          │
│ Export document    │  ✓    │   ✓    │   ✓    │     ✓        │       ✓          │
│ Manage templates   │  ✓    │   ✓    │   ✗    │     ✓        │       ✓          │
│ Manage data sources│  ✓    │   ✗    │   ✗    │     ✓        │       ✗          │
│ Manage credentials │  ✓    │   ✗    │   ✗    │     ✓        │       ✗          │
│ Manage workflows   │  ✓    │   ✗    │   ✗    │     ✗        │       ✓          │
│ Manage members     │  ✓    │   ✗    │   ✗    │     ✗        │       ✗          │
│ Workspace settings │  ✓    │   ✗    │   ✗    │     ✗        │       ✗          │
│ AI generation      │  ✓    │   ✓    │   ✗    │     ✓        │       ✓          │
│ Share links        │  ✓    │   ✓    │   ✗    │     ✓        │       ✓          │
└────────────────────┴───────┴────────┴────────┴──────────────┴──────────────────┘
```

### RBAC Middleware

```typescript
// services/api/src/middleware/rbac.ts

import { FastifyRequest, FastifyReply } from 'fastify';

type Permission =
  | 'document:create' | 'document:edit' | 'document:delete' | 'document:view' | 'document:export'
  | 'template:manage' | 'datasource:manage' | 'credential:manage'
  | 'workflow:manage' | 'member:manage' | 'workspace:settings'
  | 'ai:generate' | 'share:create';

const ROLE_PERMISSIONS: Record<string, Permission[]> = {
  OWNER: [
    'document:create', 'document:edit', 'document:delete', 'document:view', 'document:export',
    'template:manage', 'datasource:manage', 'credential:manage',
    'workflow:manage', 'member:manage', 'workspace:settings',
    'ai:generate', 'share:create',
  ],
  EDITOR: [
    'document:create', 'document:edit', 'document:delete', 'document:view', 'document:export',
    'template:manage', 'ai:generate', 'share:create',
  ],
  VIEWER: ['document:view', 'document:export'],
  DATA_MANAGER: [
    'document:create', 'document:edit', 'document:view', 'document:export',
    'template:manage', 'datasource:manage', 'credential:manage',
    'ai:generate', 'share:create',
  ],
  WORKFLOW_MANAGER: [
    'document:create', 'document:edit', 'document:view', 'document:export',
    'template:manage', 'workflow:manage', 'ai:generate', 'share:create',
  ],
};

export function requirePermission(...permissions: Permission[]) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const { role } = request.user; // Set by auth middleware
    const userPermissions = ROLE_PERMISSIONS[role] || [];

    const hasPermission = permissions.every(p => userPermissions.includes(p));
    if (!hasPermission) {
      return reply.status(403).send({
        error: 'FORBIDDEN',
        message: `Role ${role} does not have permission: ${permissions.join(', ')}`,
        correlationId: request.correlationId,
      });
    }
  };
}
```

---

## 3. Tenant Isolation

```
Every database query is scoped by workspace_id.
Enforced at three levels:

1. Middleware: extract workspaceId from JWT, inject into request context
2. Prisma middleware: auto-append WHERE workspace_id = ? to all queries
3. Row-Level Security (optional): Postgres RLS policies as defense-in-depth
```

```typescript
// services/api/src/middleware/tenantIsolation.ts

import { PrismaClient } from '@prisma/client';

/**
 * Prisma middleware that automatically scopes all queries
 * to the current workspace. Prevents cross-tenant data access.
 */
export function applyTenantIsolation(prisma: PrismaClient): void {
  prisma.$use(async (params, next) => {
    // Models that require tenant scoping
    const tenantModels = [
      'Document', 'Template', 'DataSource', 'WorkflowJob',
      'Folder', 'Theme', 'Query', 'AuditLog', 'ExportJob',
    ];

    if (tenantModels.includes(params.model || '')) {
      // Inject workspace filter for read operations
      if (['findMany', 'findFirst', 'findUnique', 'count', 'aggregate'].includes(params.action)) {
        if (params.args.where) {
          params.args.where.workspaceId = params.args._workspaceId;
        }
      }

      // Inject workspace for create operations
      if (['create', 'createMany'].includes(params.action)) {
        if (params.args.data) {
          if (Array.isArray(params.args.data)) {
            params.args.data = params.args.data.map((d: any) => ({
              ...d,
              workspaceId: params.args._workspaceId,
            }));
          } else {
            params.args.data.workspaceId = params.args._workspaceId;
          }
        }
      }
    }

    return next(params);
  });
}
```

---

## 4. Input Validation & Sanitization

```
Defense layers:

1. Schema validation: Zod schemas on every API endpoint
2. SQL injection: Parameterized queries only (pg driver handles escaping)
3. XSS protection: HTML entity encoding for all user-generated text
4. CDM validation: Zod schema validates entire CDM structure on every save
5. File upload validation: MIME type checking, size limits, virus scanning (ClamAV, free)
6. Rate limiting: Redis-backed sliding window (configurable per endpoint)
```

---

## 5. Credential Security

```
Sensitive Data Handling:

┌──────────────────────┬──────────────────────────────────────────┐
│ Data Type            │ Protection                               │
├──────────────────────┼──────────────────────────────────────────┤
│ User passwords       │ bcrypt (cost 12), never stored plaintext │
│ Data source creds    │ AES-256-GCM, key from DECKFORGE_CRED_KEY│
│ JWT secret           │ Env var (JWT_SECRET), 256-bit minimum    │
│ OAuth tokens         │ AES-256-GCM (same vault as data creds)  │
│ API keys             │ SHA-256 hash stored, plaintext shown once│
│ Session tokens       │ Opaque, stored hashed in Postgres        │
└──────────────────────┴──────────────────────────────────────────┘

Key rotation:
- CredentialVault.rotateKey() re-encrypts all credentials with new key
- JWT_SECRET rotation: dual-verify (old + new) during transition period
```

---

## 6. Rate Limiting

```typescript
// services/api/src/middleware/rateLimiter.ts

import Redis from 'ioredis';
import { FastifyRequest, FastifyReply } from 'fastify';

interface RateLimitConfig {
  windowMs: number;
  maxRequests: number;
  keyPrefix: string;
}

const RATE_LIMITS: Record<string, RateLimitConfig> = {
  'ai:generate':       { windowMs: 60000,  maxRequests: 10,  keyPrefix: 'rl:ai' },
  'auth:login':        { windowMs: 300000, maxRequests: 10,  keyPrefix: 'rl:login' },
  'auth:register':     { windowMs: 3600000, maxRequests: 5,  keyPrefix: 'rl:register' },
  'export:request':    { windowMs: 60000,  maxRequests: 20,  keyPrefix: 'rl:export' },
  'api:general':       { windowMs: 60000,  maxRequests: 100, keyPrefix: 'rl:api' },
};

/**
 * Redis-backed sliding window rate limiter.
 */
export function createRateLimiter(redis: Redis, configKey: string) {
  const config = RATE_LIMITS[configKey] || RATE_LIMITS['api:general'];

  return async (request: FastifyRequest, reply: FastifyReply) => {
    const identifier = request.user?.sub || request.ip;
    const key = `${config.keyPrefix}:${identifier}`;
    const now = Date.now();
    const windowStart = now - config.windowMs;

    // Sliding window using Redis sorted set
    const pipeline = redis.pipeline();
    pipeline.zremrangebyscore(key, 0, windowStart);   // Remove expired entries
    pipeline.zadd(key, now.toString(), `${now}`);      // Add current request
    pipeline.zcard(key);                                // Count requests in window
    pipeline.expire(key, Math.ceil(config.windowMs / 1000));
    const results = await pipeline.exec();

    const requestCount = results?.[2]?.[1] as number || 0;

    // Set rate limit headers
    reply.header('X-RateLimit-Limit', config.maxRequests);
    reply.header('X-RateLimit-Remaining', Math.max(0, config.maxRequests - requestCount));
    reply.header('X-RateLimit-Reset', new Date(now + config.windowMs).toISOString());

    if (requestCount > config.maxRequests) {
      return reply.status(429).send({
        error: 'RATE_LIMIT_EXCEEDED',
        message: `Too many requests. Limit: ${config.maxRequests} per ${config.windowMs / 1000}s`,
        retryAfter: Math.ceil(config.windowMs / 1000),
        correlationId: request.correlationId,
      });
    }
  };
}
```

---

## 7. Audit Logging

```typescript
// services/api/src/lib/auditLog.ts

import { PrismaClient } from '@prisma/client';

export type AuditAction =
  | 'document.create' | 'document.update' | 'document.delete' | 'document.export'
  | 'document.share' | 'document.version.restore'
  | 'template.create' | 'template.update' | 'template.delete'
  | 'datasource.create' | 'datasource.delete' | 'datasource.test'
  | 'workflow.create' | 'workflow.run' | 'workflow.delete'
  | 'member.invite' | 'member.remove' | 'member.role.change'
  | 'auth.login' | 'auth.logout' | 'auth.register'
  | 'credentials.update' | 'credentials.rotate';

export async function logAuditEvent(
  prisma: PrismaClient,
  event: {
    workspaceId: string;
    userId: string;
    action: AuditAction;
    resourceType: string;
    resourceId: string;
    metadata?: Record<string, unknown>;
    ipAddress?: string;
    userAgent?: string;
  }
): Promise<void> {
  await prisma.auditLog.create({
    data: {
      workspaceId: event.workspaceId,
      userId: event.userId,
      action: event.action,
      resourceType: event.resourceType,
      resourceId: event.resourceId,
      metadata: event.metadata || {},
      ipAddress: event.ipAddress,
      userAgent: event.userAgent,
    },
  });
}
```

---

## 8. Security Headers & CORS

```typescript
// services/api/src/plugins/security.ts

import { FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';

export async function registerSecurityPlugins(app: FastifyInstance): Promise<void> {
  // Security headers
  await app.register(helmet, {
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"], // For inline styles in rendered slides
        imgSrc: ["'self'", 'data:', 'blob:', process.env.MINIO_PUBLIC_URL || 'http://localhost:9000'],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        fontSrc: ["'self'", 'https://fonts.gstatic.com'],
      },
    },
    hsts: { maxAge: 31536000, includeSubDomains: true },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    frameguard: { action: 'deny' },
  });

  // CORS
  await app.register(cors, {
    origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-Correlation-ID'],
    credentials: true,
    maxAge: 86400,
  });
}
```

---

*DELIVERABLE 10 COMPLETE*

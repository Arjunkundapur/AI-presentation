# System Architecture — DeckForge

<thinking>
Key design decisions for the architecture:

1. **Separation of concerns**: The API (Fastify) handles HTTP requests and auth, the Worker (BullMQ) handles long-running tasks (AI generation, export, delivery). This keeps API response times low.

2. **CDM as the contract**: Every subsystem (editor, AI, export, data binding) speaks CDM. The CDM Zod schema is the shared package that validates all transitions.

3. **MinIO as export staging**: Exports (PPTX, PDF) are written to MinIO (S3-compatible) so the API can serve download links without holding large files in memory or Postgres.

4. **Redis triple role**: BullMQ queues, query result cache, and pub/sub for presence (V2). This keeps the infrastructure simple — one Redis instance serves three purposes.

5. **Ollama sidecar**: Runs as a separate Docker service. The API talks to it via HTTP REST. If Ollama is down, the API returns a clear error and the system degrades gracefully (editing/export still works, just no AI).

6. **Sequence diagram choices**:
   a. AI generation: user → API → Ollama → validate CDM → store → render in browser
   b. Data-bound template: user → API → query data source → apply bindings → generate CDM variants
   c. Export: user → API → enqueue BullMQ → worker renders → upload MinIO → return download link
   d. Scheduled workflow: cron checks Postgres → enqueue fan-out → generate N decks → email delivery
</thinking>

---

## 1. Component Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                              DECKFORGE SYSTEM                              │
│                                                                             │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │                          APPS LAYER                                  │   │
│  │                                                                      │   │
│  │  ┌─────────────────────────────┐                                     │   │
│  │  │        apps/web             │                                     │   │
│  │  │     (Next.js + TS)          │                                     │   │
│  │  │                             │                                     │   │
│  │  │  • Slide editor UI          │                                     │   │
│  │  │  • AI command toolbar       │                                     │   │
│  │  │  • Template manager         │                                     │   │
│  │  │  • Data source config       │                                     │   │
│  │  │  • Workflow builder         │                                     │   │
│  │  │  • Export controls          │                                     │   │
│  │  │  • Folder/doc organizer     │                                     │   │
│  │  └──────────┬──────────────────┘                                     │   │
│  │             │ HTTP/SSE                                                │   │
│  └─────────────┼────────────────────────────────────────────────────────┘   │
│                │                                                             │
│  ┌─────────────┼────────────────────────────────────────────────────────┐   │
│  │             ▼        SERVICES LAYER                                  │   │
│  │  ┌─────────────────────────────┐  ┌──────────────────────────────┐   │   │
│  │  │     services/api            │  │      services/worker         │   │   │
│  │  │   (Fastify + TS)            │  │   (Node.js + BullMQ + TS)    │   │   │
│  │  │                             │  │                              │   │   │
│  │  │  Routes:                    │  │  Processors:                 │   │   │
│  │  │  • /auth/*                  │  │  • generateDeck              │   │   │
│  │  │  • /documents/*             │  │  • exportPptx                │   │   │
│  │  │  • /templates/*             │  │  • exportPdf                 │   │   │
│  │  │  • /data-sources/*          │  │  • deliver (email)           │   │   │
│  │  │  • /ai/*                    │  │  • fanOut                    │   │   │
│  │  │  • /export/*                │  │                              │   │   │
│  │  │  • /workflows/*             │  │  Cross-cutting:              │   │   │
│  │  │                             │  │  • Idempotency checks        │   │   │
│  │  │  Middleware:                │  │  • Dead-letter queue         │   │   │
│  │  │  • JWT auth                 │  │  • Correlation ID logging    │   │   │
│  │  │  • Tenant isolation         │  │  • Retry w/ backoff          │   │   │
│  │  │  • RBAC                     │  │                              │   │   │
│  │  │  • Correlation ID           │  │                              │   │   │
│  │  │  • Structured logging       │  │                              │   │   │
│  │  └──────┬──────────────────────┘  └───────┬──────────────────────┘   │   │
│  │         │                                 │                          │   │
│  └─────────┼─────────────────────────────────┼──────────────────────────┘   │
│            │                                 │                               │
│  ┌─────────┼─────────────────────────────────┼──────────────────────────┐   │
│  │         ▼       PACKAGES LAYER            ▼                          │   │
│  │  ┌───────────────┐  ┌───────────────┐  ┌───────────────────────┐     │   │
│  │  │  packages/cdm │  │ packages/     │  │  packages/connectors  │     │   │
│  │  │               │  │ export        │  │                       │     │   │
│  │  │ • Zod schema  │  │               │  │ • IDataConnector      │     │   │
│  │  │ • validate()  │  │ • PptxExport  │  │ • PostgreSQLConnector │     │   │
│  │  │ • migrate()   │  │ • PdfExport   │  │ • GoogleSheetsConn.   │     │   │
│  │  │ • TS types    │  │ • ChartRender │  │ • QueryCache (Redis)  │     │   │
│  │  └───────────────┘  └───────────────┘  │ • RateLimiter         │     │   │
│  │                                         └───────────────────────┘     │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
│                                                                             │
│  ┌──────────────────────────────────────────────────────────────────────┐   │
│  │                      INFRASTRUCTURE LAYER                            │   │
│  │                                                                      │   │
│  │  ┌────────────┐ ┌────────────┐ ┌────────────┐ ┌────────────────┐     │   │
│  │  │ PostgreSQL │ │   Redis    │ │   MinIO    │ │    Ollama      │     │   │
│  │  │  (Prisma)  │ │            │ │  (S3-API)  │ │ (llama3 /      │     │   │
│  │  │            │ │ • BullMQ   │ │            │ │  mistral)      │     │   │
│  │  │ • Users    │ │   queues   │ │ • PPTX     │ │                │     │   │
│  │  │ • Docs     │ │ • Cache    │ │   files    │ │ • /api/generate│     │   │
│  │  │ • CDM JSON │ │ • Pub/Sub  │ │ • PDF      │ │ • /api/chat    │     │   │
│  │  │ • Jobs     │ │ • Sessions │ │   files    │ │ • Streaming    │     │   │
│  │  │ • Audit    │ │            │ │ • Images   │ │                │     │   │
│  │  └────────────┘ └────────────┘ └────────────┘ └────────────────┘     │   │
│  │                                                                      │   │
│  │  ┌────────────┐                                                      │   │
│  │  │  Mailhog   │                                                      │   │
│  │  │  (SMTP)    │                                                      │   │
│  │  │  Dev email  │                                                      │   │
│  │  └────────────┘                                                      │   │
│  └──────────────────────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Service Responsibilities Summary

| Service | Technology | Responsibilities |
|---------|-----------|-----------------|
| **apps/web** | Next.js, TypeScript, Tailwind CSS | UI rendering, slide editor, AI toolbar, data source config, workflow builder, export controls. SSR for shared decks. |
| **services/api** | Fastify, TypeScript | REST API, JWT auth, tenant isolation, RBAC, correlation ID injection, request validation, CDM CRUD, Ollama proxy, job enqueuing. |
| **services/worker** | Node.js, BullMQ, TypeScript | Background job processing: AI deck generation, PPTX/PDF export, email delivery, fan-out personalization. Retries, dead-letter queue. |
| **packages/cdm** | TypeScript, Zod | CDM Zod schemas, TypeScript types, validation, version migration. Shared across API, worker, and web. |
| **packages/export** | pptxgenjs, Puppeteer, Chart.js, node-canvas | PPTX generation, PDF generation, chart rendering to PNG. Used by worker service. |
| **packages/connectors** | pg, google-auth-library, ioredis | Data source connections, query execution, result caching, rate limiting. Used by API and worker. |
| **PostgreSQL** | postgres:16-alpine | Primary data store: users, documents (CDM as JSONB), templates, workflows, audit logs. |
| **Redis** | redis:7-alpine | BullMQ job queues, query result cache, session cache, pub/sub for presence (V2). |
| **MinIO** | minio/minio | S3-compatible object storage for export artifacts (PPTX, PDF files), uploaded images. |
| **Ollama** | ollama/ollama | Self-hosted LLM inference. Models: llama3 (fast/small tasks), mistral (complex generation). |
| **Mailhog** | mailhog/mailhog | Local SMTP server + web UI for email testing in development. |

---

## 2. Sequence Diagrams

### 2a. User Prompt → AI Deck Generation → Rendered in Browser

```
 User          Web (Next.js)     API (Fastify)     Ollama          Postgres       Web (render)
  │                │                  │                │               │               │
  │  1. Enter      │                  │                │               │               │
  │  prompt text   │                  │                │               │               │
  ├───────────────►│                  │                │               │               │
  │                │  2. POST /ai/    │                │               │               │
  │                │  generate-deck   │                │               │               │
  │                │  {prompt,        │                │               │               │
  │                │   slideCount,    │                │               │               │
  │                │   theme}         │                │               │               │
  │                ├─────────────────►│                │               │               │
  │                │                  │  3. Select     │               │               │
  │                │                  │  model         │               │               │
  │                │                  │  (mistral for  │               │               │
  │                │                  │   full deck)   │               │               │
  │                │                  │                │               │               │
  │                │                  │  4. Build      │               │               │
  │                │                  │  system prompt │               │               │
  │                │                  │  + user prompt │               │               │
  │                │                  │                │               │               │
  │                │                  │  5. POST       │               │               │
  │                │                  │  /api/generate │               │               │
  │                │                  │  {model,       │               │               │
  │                │                  │   prompt,      │               │               │
  │                │                  │   format:"json"}               │               │
  │                │                  ├───────────────►│               │               │
  │                │                  │                │               │               │
  │                │                  │  6. Stream     │               │               │
  │                │   SSE tokens     │  tokens back   │               │               │
  │                │◄─ ─ ─ ─ ─ ─ ─ ─ │◄─ ─ ─ ─ ─ ─ ─│               │               │
  │  show typing  │                  │                │               │               │
  │◄─ ─ ─ ─ ─ ─ ─│                  │                │               │               │
  │                │                  │  7. Collect    │               │               │
  │                │                  │  complete JSON │               │               │
  │                │                  │  response      │               │               │
  │                │                  │◄───────────────│               │               │
  │                │                  │                                │               │
  │                │                  │  8. Parse JSON                 │               │
  │                │                  │  response                     │               │
  │                │                  │                                │               │
  │                │                  │  9. Validate                   │               │
  │                │                  │  against CDM                   │               │
  │                │                  │  Zod schema                    │               │
  │                │                  │                                │               │
  │                │                  │  ┌──────────────────────┐      │               │
  │                │                  │  │ INVALID? Retry up to │      │               │
  │                │                  │  │ 3x with error in    │      │               │
  │                │                  │  │ prompt context       │      │               │
  │                │                  │  └──────────────────────┘      │               │
  │                │                  │                                │               │
  │                │                  │  10. Create    │               │               │
  │                │                  │  document +    │               │               │
  │                │                  │  version       │               │               │
  │                │                  ├───────────────────────────────►│               │
  │                │                  │               INSERT doc       │               │
  │                │                  │               INSERT version   │               │
  │                │                  │◄───────────────────────────────│               │
  │                │                  │                                │               │
  │                │  11. Return      │                                │               │
  │                │  {docId, cdm}    │                                │               │
  │                │◄─────────────────│                                │               │
  │                │                                                                   │
  │                │  12. Render CDM                                                    │
  │                │  slides via                                                        │
  │                │  React components                                                  │
  │                ├──────────────────────────────────────────────────────────────────►│
  │                │                                                                   │
  │  13. See deck │                                                                   │
  │◄───────────────│                                                                   │
  │                │                                                                   │
```

### 2b. Data-Bound Template Run → Personalized Decks

```
 User          API (Fastify)    Postgres       DataConnector     Redis (Cache)   Worker
  │                │               │               │                │              │
  │  1. POST       │               │               │                │              │
  │  /workflows/   │               │               │                │              │
  │  run-now       │               │               │                │              │
  │  {templateId,  │               │               │                │              │
  │   dataSourceId,│               │               │                │              │
  │   queryId}     │               │               │                │              │
  ├───────────────►│               │               │                │              │
  │                │               │               │                │              │
  │                │  2. Load      │               │                │              │
  │                │  template     │               │                │              │
  │                │  + query      │               │                │              │
  │                │  + bindings   │               │                │              │
  │                ├──────────────►│               │                │              │
  │                │◄──────────────│               │                │              │
  │                │               │               │                │              │
  │                │  3. Check cache                                │              │
  │                ├──────────────────────────────────────────────►│              │
  │                │                                MISS            │              │
  │                │◄──────────────────────────────────────────────│              │
  │                │               │               │                │              │
  │                │  4. Execute query              │                │              │
  │                │  against data source           │                │              │
  │                ├──────────────────────────────►│                │              │
  │                │                               │                │              │
  │                │  5. Return result set          │                │              │
  │                │  (N rows)                      │                │              │
  │                │◄──────────────────────────────│                │              │
  │                │               │               │                │              │
  │                │  6. Cache results              │                │              │
  │                ├──────────────────────────────────────────────►│              │
  │                │               │               │                │              │
  │                │  7. For each row (N rows):     │                │              │
  │                │     Clone template CDM          │                │              │
  │                │     Replace {{bindings}}        │                │              │
  │                │     with row values             │                │              │
  │                │               │               │                │              │
  │                │  8. Enqueue N GenerateJob      │                │              │
  │                │  (one per personalized CDM)     │                │              │
  │                ├─────────────────────────────────────────────────────────────►│
  │                │               │               │                │              │
  │                │  9. Create    │               │                │              │
  │                │  workflow_run │               │                │              │
  │                │  record       │               │                │              │
  │                ├──────────────►│               │                │              │
  │                │               │               │                │              │
  │  10. Return    │               │               │                │              │
  │  {runId,       │               │               │                │              │
  │   jobCount: N} │               │               │                │              │
  │◄───────────────│               │               │                │              │
  │                │               │               │                │              │
  │                │               │               │                │              │
  │                │               │  11. Worker processes each job:               │
  │                │               │      • Validate personalized CDM              │
  │                │               │      • Store as new document                  │
  │                │               │      • Update workflow_run status             │
  │                │               │◄─────────────────────────────────────────────│
  │                │               │               │                │              │
```

### 2c. CDM → PPTX/PDF Export Pipeline

```
 User          Web           API (Fastify)   Redis/BullMQ    Worker          MinIO        Postgres
  │              │               │               │              │              │              │
  │  1. Click    │               │               │              │              │              │
  │  "Export     │               │               │              │              │              │
  │  as PPTX"    │               │               │              │              │              │
  ├─────────────►│               │               │              │              │              │
  │              │  2. POST      │               │              │              │              │
  │              │  /export/     │               │              │              │              │
  │              │  request      │               │              │              │              │
  │              │  {docId,      │               │              │              │              │
  │              │   format:     │               │              │              │              │
  │              │   "pptx"}     │               │              │              │              │
  │              ├──────────────►│               │              │              │              │
  │              │               │               │              │              │              │
  │              │               │  3. Create    │              │              │              │
  │              │               │  export_job   │              │              │              │
  │              │               │  record       │              │              │              │
  │              │               │  status:      │              │              │              │
  │              │               │  "queued"     │              │              │              │
  │              │               ├──────────────────────────────────────────────────────────►│
  │              │               │               │              │              │              │
  │              │               │  4. Enqueue   │              │              │              │
  │              │               │  ExportJob    │              │              │              │
  │              │               ├──────────────►│              │              │              │
  │              │               │               │              │              │              │
  │              │  5. Return    │               │              │              │              │
  │              │  {exportId,   │               │              │              │              │
  │              │   status:     │               │              │              │              │
  │              │   "queued"}   │               │              │              │              │
  │              │◄──────────────│               │              │              │              │
  │              │               │               │              │              │              │
  │ 6. Poll      │               │               │              │              │              │
  │ GET /export/ │               │               │              │              │              │
  │ status/{id}  │               │               │              │              │              │
  │─ ─ ─ ─ ─ ─►│─ ─ ─ ─ ─ ─ ─►│               │              │              │              │
  │              │               │               │  7. Dequeue  │              │              │
  │              │               │               │  ExportJob   │              │              │
  │              │               │               ├─────────────►│              │              │
  │              │               │               │              │              │              │
  │              │               │               │              │  8. Load CDM │              │
  │              │               │               │              │  from Postgres│              │
  │              │               │               │              ├──────────────────────────►│
  │              │               │               │              │◄──────────────────────────│
  │              │               │               │              │              │              │
  │              │               │               │              │  9. If PPTX: │              │
  │              │               │               │              │  CDM → pptxgenjs           │
  │              │               │               │              │  → .pptx buffer            │
  │              │               │               │              │              │              │
  │              │               │               │              │  If PDF:     │              │
  │              │               │               │              │  CDM → HTML  │              │
  │              │               │               │              │  → Puppeteer │              │
  │              │               │               │              │  → .pdf buffer              │
  │              │               │               │              │              │              │
  │              │               │               │              │  10. Upload  │              │
  │              │               │               │              │  to MinIO    │              │
  │              │               │               │              ├─────────────►│              │
  │              │               │               │              │  {bucket:    │              │
  │              │               │               │              │   exports,   │              │
  │              │               │               │              │   key: uuid} │              │
  │              │               │               │              │◄─────────────│              │
  │              │               │               │              │              │              │
  │              │               │               │              │  11. Update  │              │
  │              │               │               │              │  export_job: │              │
  │              │               │               │              │  status=done,│              │
  │              │               │               │              │  fileUrl     │              │
  │              │               │               │              ├──────────────────────────►│
  │              │               │               │              │              │              │
  │ 12. Poll     │               │               │              │              │              │
  │ returns      │               │               │              │              │              │
  │ {status:     │               │               │              │              │              │
  │  "completed",│               │               │              │              │              │
  │  downloadUrl}│               │               │              │              │              │
  │◄─ ─ ─ ─ ─ ─│◄─ ─ ─ ─ ─ ─ ─│               │              │              │              │
  │              │               │               │              │              │              │
  │ 13. GET      │               │               │              │              │              │
  │ /export/     │               │               │              │              │              │
  │ download/    │               │               │              │              │              │
  │ {exportId}   │               │               │              │              │              │
  ├─────────────►│──────────────►│  14. Generate │              │              │              │
  │              │               │  presigned URL│              │              │              │
  │              │               ├──────────────────────────────────────────►│              │
  │              │               │◄──────────────────────────────────────────│              │
  │              │               │               │              │              │              │
  │  15. Redirect│               │               │              │              │              │
  │  to presigned│               │               │              │              │              │
  │  MinIO URL   │               │              │              │              │              │
  │◄─────────────│◄──────────────│               │              │              │              │
  │              │               │               │              │              │              │
  │  16. Download│               │               │              │              │              │
  │  .pptx file  │               │               │              │              │              │
  │◄─────────────────────────────────────────────────────────────│              │              │
  │              │               │               │              │              │              │
```

### 2d. Scheduled Workflow → Fan-Out Generation → Email Delivery

```
 node-cron       Postgres        API            Redis/BullMQ    Worker         MinIO      Nodemailer
  │                │               │               │              │              │            │
  │  1. Every      │               │               │              │              │            │
  │  minute: check │               │               │              │              │            │
  │  due workflows │               │               │              │              │            │
  ├───────────────►│               │               │              │              │            │
  │  SELECT * FROM │               │               │              │              │            │
  │  workflow_jobs │               │               │              │              │            │
  │  WHERE         │               │               │              │              │            │
  │  next_run_at   │               │               │              │              │            │
  │  <= NOW()      │               │               │              │              │            │
  │◄───────────────│               │               │              │              │            │
  │                │               │               │              │              │            │
  │  2. For each   │               │               │              │              │            │
  │  due workflow: │               │               │              │              │            │
  │  Enqueue       │               │               │              │              │            │
  │  FanOutJob     │               │               │              │              │            │
  ├──────────────────────────────────────────────►│              │              │            │
  │                │               │               │              │              │            │
  │  3. Update     │               │               │              │              │            │
  │  next_run_at   │               │               │              │              │            │
  │  based on cron │               │               │              │              │            │
  │  expression    │               │               │              │              │            │
  ├───────────────►│               │               │              │              │            │
  │                │               │               │              │              │            │
  │                │               │               │  4. Dequeue  │              │            │
  │                │               │               │  FanOutJob   │              │            │
  │                │               │               ├─────────────►│              │            │
  │                │               │               │              │              │            │
  │                │               │               │              │  5. Load     │            │
  │                │               │               │              │  template +  │            │
  │                │               │               │              │  query +     │            │
  │                │               │               │              │  bindings    │            │
  │                │               │               │              ├─────────────────────────►│
  │                │               │               │              │              │    (N/A)   │
  │                │  ◄────────────────────────────────────────────│              │            │
  │                │               │               │              │              │            │
  │                │               │               │              │  6. Execute  │            │
  │                │               │               │              │  query on    │            │
  │                │               │               │              │  data source │            │
  │                │               │               │              │  → N rows    │            │
  │                │               │               │              │              │            │
  │                │               │               │              │  7. For each │            │
  │                │               │               │              │  row:        │            │
  │                │               │               │              │  Clone CDM,  │            │
  │                │               │               │              │  apply       │            │
  │                │               │               │              │  bindings    │            │
  │                │               │               │              │              │            │
  │                │               │               │              │  8. Enqueue  │            │
  │                │               │               │  N ExportJob │  N export    │            │
  │                │               │               │◄─────────────│  jobs        │            │
  │                │               │               │              │              │            │
  │                │               │               │              │              │            │
  │                │               │               │  9. Workers pick up export jobs:         │
  │                │               │               │              │              │            │
  │                │               │               │              │  10. Render  │            │
  │                │               │               │              │  CDM → PPTX  │            │
  │                │               │               │              │  or PDF      │            │
  │                │               │               │              │              │            │
  │                │               │               │              │  11. Upload  │            │
  │                │               │               │              │  to MinIO    │            │
  │                │               │               │              ├─────────────►│            │
  │                │               │               │              │◄─────────────│            │
  │                │               │               │              │              │            │
  │                │               │               │              │  12. Enqueue │            │
  │                │               │               │  DeliverJob  │  delivery    │            │
  │                │               │               │◄─────────────│  job         │            │
  │                │               │               │              │              │            │
  │                │               │               │              │              │            │
  │                │               │               │  13. Worker picks up DeliverJob:         │
  │                │               │               │              │              │            │
  │                │               │               │              │  14. Generate│            │
  │                │               │               │              │  presigned   │            │
  │                │               │               │              │  download URL│            │
  │                │               │               │              ├─────────────►│            │
  │                │               │               │              │◄─────────────│            │
  │                │               │               │              │              │            │
  │                │               │               │              │  15. Send    │            │
  │                │               │               │              │  email with  │            │
  │                │               │               │              │  attachment/ │            │
  │                │               │               │              │  download    │            │
  │                │               │               │              │  link        │            │
  │                │               │               │              ├────────────────────────►│
  │                │               │               │              │              │            │
  │                │               │               │              │              │  16. SMTP  │
  │                │               │               │              │              │  delivery  │
  │                │               │               │              │              │  (Mailhog  │
  │                │               │               │              │              │  in dev)   │
  │                │               │               │              │              │            │
  │                │               │               │              │  17. Update  │            │
  │                │               │               │              │  workflow_run│            │
  │                │               │               │              │  status =    │            │
  │                │               │               │              │  "completed" │            │
  │                │  ◄────────────────────────────────────────────│              │            │
  │                │               │               │              │              │            │
  │                │               │               │  ┌───────────────────────┐   │            │
  │                │               │               │  │ ON FAILURE:           │   │            │
  │                │               │               │  │ • Retry 3x w/ backoff│   │            │
  │                │               │               │  │ • Move to DLQ        │   │            │
  │                │               │               │  │ • Log structured err │   │            │
  │                │               │               │  │ • Update run status  │   │            │
  │                │               │               │  │   = "failed"          │   │            │
  │                │               │               │  └───────────────────────┘   │            │
  │                │               │               │              │              │            │
```

---

## 3. Data Flow Summary

```
┌─────────────┐      ┌───────────┐      ┌────────────┐      ┌──────────────┐
│   Prompt /  │      │   CDM     │      │  Postgres  │      │   Browser    │
│   Outline   │─────►│ (via AI + │─────►│  (JSONB    │─────►│   Render     │
│   Import    │      │  Ollama)  │      │   storage) │      │  (React)     │
└─────────────┘      └───────────┘      └────────────┘      └──────────────┘
                          │                    │
                          │                    │
                     ┌────▼────┐          ┌────▼────┐
                     │ Export  │          │ Version │
                     │ Pipeline│          │ History │
                     └────┬────┘          └─────────┘
                          │
              ┌───────────┼───────────┐
              ▼           ▼           ▼
        ┌──────────┐ ┌─────────┐ ┌────────┐
        │  PPTX    │ │   PDF   │ │ Charts │
        │(pptxgenjs)│ │(Puppeteer)│ │(Chart.js)│
        └─────┬────┘ └────┬────┘ └───┬────┘
              │           │          │
              └─────┬─────┘          │
                    ▼                │
              ┌──────────┐           │
              │  MinIO   │◄──────────┘
              │ (storage)│
              └──────────┘
```

---

## 4. Cross-Cutting Concerns

| Concern | Implementation |
|---------|---------------|
| **Correlation IDs** | Generated at API entry point (UUID v4). Passed to all logs, job payloads, and downstream calls. |
| **Structured Logging** | pino logger with JSON output. Fields: `correlationId`, `userId`, `workspaceId`, `route`, `durationMs`, `level`. |
| **Error Handling** | Fastify error handler maps errors to HTTP status codes. All errors include `correlationId` for tracing. |
| **Health Checks** | Each service exposes `GET /health` returning `{status, version, uptime, dependencies}`. Docker Compose uses these for `healthcheck`. |
| **Graceful Shutdown** | SIGTERM triggers: stop accepting new requests → drain active requests → close DB pool → close Redis → exit. |
| **Tenant Isolation** | Prisma middleware prepends `WHERE workspace_id = ?` to all queries. No cross-workspace data access possible. |
| **Authentication** | JWT (access token 15m + refresh token 7d). Token stored in httpOnly cookie. |
| **Rate Limiting** | Token bucket per user per endpoint via Redis. Default: 100 req/min for API, 10 req/min for AI endpoints. |

---

*DELIVERABLE 2 COMPLETE*

<notes>
**Assumptions made:**
- Single Redis instance serves queues, cache, and pub/sub; this is adequate for self-hosted single-machine deployment. For multi-node production, Redis Cluster or separate instances would be recommended.
- Ollama runs as a sidecar container; if it's unavailable, the system degrades gracefully (editing/export work, AI features return an error).
- MinIO presigned URLs are used for downloads to avoid proxying large files through the API.
- The cron scheduler runs as a process within the worker service, not as a separate service, to reduce container count.

**Known limitations of free tools:**
- Ollama has no built-in load balancing for concurrent requests; heavy AI usage may bottleneck on the single instance.
- BullMQ requires Redis 5+; the redis:7-alpine image is used for compatibility.
- Puppeteer in Docker requires `--no-sandbox` flag and significant memory (Chromium uses ~200MB per render).

**Production changes:**
- Add nginx or Caddy as a reverse proxy with TLS termination
- Add Prometheus metrics scraping from all services
- Consider separating Redis for queues vs. cache for independent scaling
- Add pgBouncer for Postgres connection pooling
- Container orchestration via Kubernetes with HPA for worker auto-scaling
</notes>

# Product Requirements Document — DeckForge

> AI-Powered Presentation Platform — Self-Hosted, Open-Source

---

## 1. Problem Statement

Creating data-driven presentations is a tedious, error-prone loop: copy data from spreadsheets or databases, paste into slides, tweak formatting, repeat for every recipient or time period. When the data changes, every deck is instantly stale. Meanwhile, AI tools can draft slide content but lack the ability to bind to live data or personalize at scale.

**DeckForge** merges AI-native authoring with data-driven automation into a single, fully self-hosted, zero-cost platform.

---

## 2. Target Users & Personas

### Persona 1: Alex — Marketing Operations Lead

| Attribute | Detail |
|-----------|--------|
| **Role** | Marketing Ops at a mid-size B2B SaaS company (50–200 employees) |
| **Tech comfort** | Comfortable with spreadsheets, basic SQL, Zapier-level automation |
| **Pain today** | Builds 20+ regional performance decks per month by hand from Google Sheets data. Each deck takes ~45 min. Updates are manual and error-prone. |
| **Success metric** | Reduce deck-creation time from 45 min to < 5 min; eliminate stale-data errors. |

**Jobs-to-be-done:**
1. Connect a Google Sheet as a data source, map columns to slide placeholders, and generate 20 personalized decks in one click.
2. Schedule a weekly workflow that re-pulls data every Monday 8 AM, regenerates regional decks, and emails each regional manager their copy.
3. Apply conditional narrative rules (e.g., if growth > 10% show "strong growth" callout; if negative show "attention needed" callout).
4. Export all decks as branded PPTX files for stakeholders who live in PowerPoint.

---

### Persona 2: Priya — Product Manager

| Attribute | Detail |
|-----------|--------|
| **Role** | PM at a tech startup |
| **Tech comfort** | Non-technical; comfortable with writing and visual tools but not code |
| **Pain today** | Spends 2–3 hours per sprint building roadmap updates, board decks, and customer-facing pitch decks from scratch. Formatting consumes more time than thinking. |
| **Success metric** | Go from rough outline to polished draft in < 10 min with AI assistance. |

**Jobs-to-be-done:**
1. Type a prompt or paste an outline and get a complete, well-structured first draft deck in seconds.
2. Iterate on individual slides with AI: "make this slide more concise," "rewrite in a persuasive tone," "suggest a better layout for this data."
3. Apply a company theme (colors, fonts, logo) to any deck, including AI-generated ones.
4. Share a read-only link with board members; export to PDF for the investor data room.
5. Organize decks in folders and save reusable templates.

---

### Persona 3: Raj — Revenue Operations Analyst

| Attribute | Detail |
|-----------|--------|
| **Role** | RevOps analyst supporting multiple sales teams |
| **Tech comfort** | SQL-fluent, comfortable with APIs and dashboards |
| **Pain today** | Pulls pipeline and forecast data from PostgreSQL, pastes into exec decks, and manually updates charts. Runs a similar process for 4 regional VPs every week. |
| **Success metric** | Fully automated weekly pipeline review deck per VP, with live charts generated from SQL queries. |

**Jobs-to-be-done:**
1. Connect directly to the company PostgreSQL reporting database and write/save parameterized queries.
2. Design a template deck with chart blocks bound to query result sets.
3. Run a fan-out workflow that generates one personalized deck per VP, each scoped to their region.
4. Embed auto-generated bar/line/pie charts rendered from live query results.
5. Set up a dead-letter queue alert so failed generations are visible immediately.

---

## 3. Product Scope

### 3.1 MVP Scope (What Ships First)

The MVP is a **single-user, self-hosted deployment** focused on proving two core loops: AI-drafting and data-bound generation.

| Area | Included in MVP |
|------|----------------|
| **AI Authoring** | Prompt → deck generation via Ollama (llama3/mistral). Single-slide rewrite. |
| **CDM** | Full Canonical Document Model with versioning (snapshot-based). |
| **Editor** | Web-based slide editor: view all slides, select/edit blocks, AI toolbar. |
| **Data Sources** | PostgreSQL connector with parameterized queries. |
| **Templates & Bindings** | Create template from any deck; bind placeholders to query columns. |
| **Export** | PPTX export (pptxgenjs) and PDF export (Puppeteer). Deterministic output. |
| **Themes** | One built-in theme; ability to create custom themes (colors, fonts, logos). |
| **Auth** | JWT + bcrypt, single workspace. |
| **Infra** | Docker Compose with all services (Postgres, Redis, MinIO, Ollama, Mailhog). |
| **Workers** | BullMQ job queue: generate, export, deliver job types. |
| **Delivery** | Export download link; email delivery via Nodemailer + SMTP. |

### 3.2 V1 Scope (Post-MVP)

Adds multi-user, scale, and polish.

| Area | Added in V1 |
|------|------------|
| **Multi-user** | Workspace memberships, RBAC (owner/editor/viewer/data_manager/workflow_manager). |
| **Google Sheets** | Google Sheets connector via Sheets API v4 with OAuth2. |
| **Workflows** | Cron-scheduled workflows, trigger-based workflows, fan-out personalization. |
| **Template Library** | Pre-built template gallery with categories. |
| **Folders** | Folder hierarchy for organizing docs and templates. |
| **Share Links** | Public/private share links with optional password. |
| **Charts** | Chart.js-rendered bar, line, pie, doughnut charts from query results. |
| **Audit Logging** | Structured audit log for all state-changing operations. |
| **Conditional Narratives** | Rule engine for data-bound text (if/else on data values). |
| **Layout Suggestions** | AI-powered layout suggestions based on content density. |
| **Image Generation** | AI image generation via self-hosted AUTOMATIC1111 Stable Diffusion. |

### 3.3 V2 Scope (Future)

Adds real-time collaboration and enterprise readiness.

| Area | Added in V2 |
|------|------------|
| **Real-time Collaboration** | Yjs CRDT-based multi-cursor editing, presence indicators via Redis pub/sub. |
| **Commenting** | Slide-level and block-level comments with @mentions. |
| **Version Diffing** | Visual side-by-side diff of document versions. |
| **Translation** | AI-powered deck translation (multi-language packs). |
| **Advanced Security** | HashiCorp Vault integration, SSO/SAML, IP allowlisting. |
| **Analytics** | Deck view analytics for shared links (view count, time spent). |
| **Additional Connectors** | REST API connector, CSV upload, Airtable connector. |
| **Presentation Mode** | Full-screen web-based presentation with speaker notes view. |
| **Plugin System** | Custom block types and connector plugins via a defined API. |

---

## 4. Explicit Non-Goals

These are deliberately excluded from all planned scope tiers:

1. **No paid services or external API dependencies.** The system must run entirely on local Docker Compose with zero cloud costs. This includes: no Auth0, no Stripe, no Vercel, no AWS, no OpenAI API, no Pusher, no Ably, no PagerDuty (in-app only).
2. **No mobile-native app.** The web UI must be responsive but we will not build iOS/Android apps.
3. **No PPTX as source of truth.** PPTX is an export format only. The Canonical Document Model (CDM) stored in PostgreSQL is the single source of truth.
4. **No proprietary UI cloning.** We will not replicate Google Slides, PowerPoint, or Canva UIs or branding. DeckForge has its own design language.
5. **No social features.** No public gallery, no likes/follows, no community marketplace.
6. **No video/audio embedding in MVP/V1.** Slides contain static content blocks; video support may come in V2+ via embed blocks.
7. **No custom AI model training or fine-tuning.** We use off-the-shelf open-source LLMs (llama3, mistral) via Ollama exactly as distributed.
8. **No per-seat billing or monetization layer.** This is an internal/self-hosted tool, not a SaaS product.

---

## 5. Functional Requirements

### 5.1 AI Authoring

| ID | Requirement |
|----|------------|
| AI-01 | System accepts a text prompt (up to 2000 chars) and generates a complete deck CDM via Ollama. |
| AI-02 | System accepts a structured outline (title + bullet hierarchy) and generates a deck with matching structure. |
| AI-03 | User can select a single slide and send an edit instruction (rewrite, expand, condense, change tone). The AI returns only the modified slide. |
| AI-04 | AI output is validated against the CDM Zod schema before saving. Invalid output triggers an automatic retry with the validation error appended to the prompt. Max 3 retries. |
| AI-05 | Model routing: small tasks (rewrite, tone change) → llama3; full deck generation → mistral. Configurable via environment variable. |
| AI-06 | All AI responses stream token-by-token to the client via SSE for perceived responsiveness. |

### 5.2 Data Connectivity

| ID | Requirement |
|----|------------|
| DC-01 | User can add a PostgreSQL data source with host, port, database, username, password. Credentials stored encrypted in Postgres via pgcrypto. |
| DC-02 | User can test a data source connection and see success/failure with error details. |
| DC-03 | User can write and save parameterized SQL queries against a connected data source. |
| DC-04 | Query results are cached in Redis with a configurable TTL (default 5 min). Manual cache invalidation endpoint available. |
| DC-05 | User can add a Google Sheets data source via OAuth2 (V1). |
| DC-06 | Rate limiting via token bucket (Redis-backed) prevents runaway queries. |

### 5.3 Templates & Bindings

| ID | Requirement |
|----|------------|
| TB-01 | Any document can be saved as a template. |
| TB-02 | Placeholders in text blocks use `{{column_name}}` syntax, resolved at generation time from query result rows. |
| TB-03 | Chart blocks bind to a named query; the chart re-renders from the latest result set at generation time. |
| TB-04 | Conditional rules can show/hide blocks or swap text based on data values (`{{#if column > threshold}}`). |

### 5.4 Export

| ID | Requirement |
|----|------------|
| EX-01 | PPTX export via pptxgenjs produces a valid `.pptx` file. |
| EX-02 | PDF export via Puppeteer produces a multi-page PDF with one slide per page. |
| EX-03 | Exports are deterministic: same CDM input → byte-identical output (modulo timestamps, which are pinned). |
| EX-04 | Export jobs run in a BullMQ worker. Client polls for status and downloads from MinIO when complete. |
| EX-05 | Charts are rendered to PNG via Chart.js + node-canvas and embedded in both PPTX and PDF exports. |

### 5.5 Workflows & Delivery

| ID | Requirement |
|----|------------|
| WF-01 | User can create a cron-scheduled workflow that re-generates a template-bound deck on a schedule. |
| WF-02 | Fan-out: one template + one multi-row query → N personalized decks (one per row). |
| WF-03 | Delivery: generated decks are emailed to recipients via Nodemailer + SMTP. |
| WF-04 | Dead-letter queue captures failed jobs; failed jobs can be retried manually. |
| WF-05 | All jobs have idempotency keys — duplicate submissions are no-ops. |

### 5.6 Collaboration (V2)

| ID | Requirement |
|----|------------|
| CO-01 | Multiple users can edit the same document simultaneously with cursors visible. |
| CO-02 | Edits are merged via Yjs CRDT with no data loss. |
| CO-03 | Presence (who is viewing which slide) is broadcast via Redis pub/sub. |

---

## 6. Non-Functional Requirements

| Category | Requirement |
|----------|------------|
| **Performance** | AI deck generation < 30s for a 10-slide deck on a machine with 16 GB RAM and a 4-core CPU running Ollama with llama3 7B. |
| **Latency** | API p95 response time < 200ms for non-AI, non-export endpoints. |
| **Storage** | CDM snapshots are stored as JSONB in Postgres. Average deck size ~50 KB. System must handle 10,000+ documents per workspace. |
| **Export throughput** | Worker can process 10 concurrent export jobs. PPTX export < 5s per deck; PDF export < 10s per deck. |
| **Auth** | JWT tokens expire in 15 min with refresh tokens valid for 7 days. bcrypt cost factor ≥ 12. |
| **Logging** | All logs are structured JSON (pino). Every request and job carries a correlation ID. |
| **Reliability** | BullMQ jobs have 3 retry attempts with exponential backoff. Dead-letter queue for permanent failures. |
| **Security** | Workspace tenant isolation enforced at the data layer (Prisma middleware). RBAC on all endpoints (V1+). |

---

## 7. Deployment Architecture

### All Self-Hosted, Zero-Cost Infrastructure

DeckForge runs entirely in a single `docker-compose.yml` with **no external service dependencies**:

| Service | Image / Technology | Purpose |
|---------|-------------------|---------|
| **web** | Next.js (custom Dockerfile) | Frontend application |
| **api** | Fastify (custom Dockerfile) | REST API |
| **worker** | Node.js + BullMQ (custom Dockerfile) | Background job processing |
| **postgres** | `postgres:16-alpine` | Primary database |
| **redis** | `redis:7-alpine` | Cache, queues, pub/sub |
| **minio** | `minio/minio` | S3-compatible object storage for exports |
| **ollama** | `ollama/ollama` | Self-hosted LLM inference |
| **mailhog** | `mailhog/mailhog` | Local SMTP + web UI for email testing |

**Production migration notes:**
- Swap MinIO for any S3-compatible storage (AWS S3, Cloudflare R2, etc.)
- Swap Mailhog for production SMTP (SendGrid, SES, Postfix — all have free tiers or are self-hostable)
- Add Caddy or nginx as a reverse proxy with auto-TLS (both free)
- Optionally swap environment variable secrets for HashiCorp Vault (free open-source edition)
- All components remain self-hostable on a single VM or Kubernetes cluster

---

## 8. Success Metrics

| Metric | Target |
|--------|--------|
| Time to first draft (AI) | < 30 seconds from prompt submission |
| Data-bound deck generation | < 10 seconds per deck variant |
| Export latency (PPTX) | < 5 seconds per deck |
| Export latency (PDF) | < 10 seconds per deck |
| Fan-out throughput | 50+ personalized decks per workflow run |
| System uptime (self-hosted) | Docker Compose recovers from any single container crash via restart policies |

---

## 9. Open Questions & Assumptions

### Assumptions
1. Users have Docker and Docker Compose installed (or are willing to install them).
2. Host machine has at least 16 GB RAM for running Ollama with 7B parameter models.
3. Google Sheets OAuth2 requires users to create their own Google Cloud project and credentials (free, but requires a Google account).
4. The AUTOMATIC1111 Stable Diffusion API for image generation (V1) requires a GPU-capable host or will fall back to placeholder images.

### Open Questions
1. Should the MVP support importing existing PPTX files and converting to CDM? (Current answer: No — deferred to V2.)
2. Maximum deck size in slides? (Current assumption: 100 slides per deck.)
3. Should the query cache be shared across workspaces or per-workspace? (Current assumption: per-workspace.)

---

*DELIVERABLE 1 COMPLETE*

<notes>
**Assumptions made:**
- Personas are representative of B2B internal tools use cases, not consumer/prosumer
- MVP is single-user to simplify auth and reduce surface area; multi-user is V1
- Google Sheets connector deferred to V1 due to OAuth2 complexity
- Real-time collaboration (Yjs) is V2 because CRDT implementation is significant engineering effort

**Known limitations of free tools:**
- Ollama with 7B models has a ~4K token context window; deck generation prompts must be compact
- node-canvas requires native dependencies (cairo, pango) which increases Docker image size
- Puppeteer/Chromium in Docker requires careful sandboxing flags (--no-sandbox in containers)
- AUTOMATIC1111 requires a GPU for reasonable image generation speed; CPU fallback is very slow

**Production changes:**
- Add Caddy for auto-TLS (free, FOSS)
- Swap EnvironmentCredentialVault for HashiCorp Vault (free OSS edition)
- Add Prometheus + Grafana (both free) for metrics and dashboards
- Add pg_dump cron for automated Postgres backups
- Consider pgBouncer (free) for connection pooling at scale
</notes>

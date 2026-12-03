<div align="center">

<h1>DeckForge</h1>

<p><strong>From a blank page to a deck you can edit.</strong></p>

<p>Local AI for drafting, editing, and exporting presentations.</p>

<p><a href="#how-a-deck-takes-shape">How it works</a> · <a href="#local-development">Local development</a> · <a href="#design-notes">Design notes</a></p>

</div>

```text
           ╭────────────╮      ╭────────────╮      ╭────────────╮
           │ 01  PROMPT │ ───▶ │ 02  SLIDES │ ───▶ │ 03  EXPORT │
           │     ✦      │      │  ▬  ▬  ▬   │      │ PDF · PPTX │
           ╰────────────╯      ╰────────────╯      ╰────────────╯
```

DeckForge is a TypeScript prototype for building presentations with a local language model. Start with a brief, turn it into a draft in the browser, then revise individual slides and queue an export to PDF or PowerPoint.

The design choice at the center of the project is to store a deck as structured data. **Sections, slides, blocks, and theme settings** live in a shared document model. The editor can display the draft as separate blocks, and both exporters can work from the same saved document.

## How a deck takes shape

| Step | What DeckForge does |
| --- | --- |
| **Draft** | The dashboard sends a brief to the Fastify API. Ollama returns JSON with a draft deck, which the dashboard saves as a document. The API also has an outline suggestion endpoint. |
| **Revise** | The editor lets you navigate the deck and ask the model to revise a selected slide. The API saves document snapshots when content changes. |
| **Export** | The API queues a PDF or PPTX job with BullMQ. A separate worker renders the file, uploads it to MinIO, and records the result. The editor shows the job ID, and the export API exposes its status. |

```mermaid
flowchart LR
    Web["Next.js dashboard and editor"] --> API["Fastify API"]
    API --> Ollama["Ollama · local model"]
    Ollama -->|Slide JSON| API
    API -->|Documents and snapshots| DB[("PostgreSQL")]
    API -->|Export job| Queue["BullMQ · Redis"]
    Queue --> Worker["Export worker"]
    Worker -->|PDF or PPTX| Storage[("MinIO")]
    Worker -->|Job status| DB
```

Try this prompt after local setup:

> Create a five-slide field guide to the night sky for first-time stargazers. Open with why darkness matters, introduce three easy constellations, and close with a checklist for the first night out.

Then select a slide and ask for a focused edit, such as “Turn this into three short bullets for someone who has never used a star chart.”

## Local development

Use **Node.js 20 or newer**, **pnpm 9**, and **Docker Compose**. Run the app processes on your host so the browser and the sample environment can use their localhost URLs.

```bash
git clone https://github.com/Arjunkundapur/AI-presentation.git
cd AI-presentation
cp .env.example .env
docker compose up -d --wait postgres redis minio ollama mailhog
docker compose exec ollama ollama pull mistral
pnpm install --no-frozen-lockfile
```

In `.env`, set a fresh `JWT_SECRET` and a 64-character hexadecimal `DECKFORGE_CREDENTIAL_KEY`. You can generate each value with `openssl rand -hex 32`. Use the localhost service addresses from the example when running the app on your host. The dashboard's AI generation request uses `mistral` by default.

From the repo root, load the environment and initialize the **local development database**. Build the shared packages before starting the app.

```bash
set -a
. ./.env
set +a

pnpm --filter @deckforge/api db:generate
pnpm --filter @deckforge/api db:push
pnpm --filter @deckforge/cdm build
pnpm --filter @deckforge/layout build
pnpm --filter @deckforge/export build
```

Start these in separate terminals from the repo root. Load `.env` in each terminal as shown above.

| Process | Command | Where to look |
| --- | --- | --- |
| Web | `pnpm --filter @deckforge/web dev` | [Dashboard and registration](http://localhost:3000) |
| API | `pnpm --filter @deckforge/api dev` | [API health](http://localhost:3001/api/v1/health) |
| Worker | `pnpm --filter @deckforge/worker dev` | Worker logs and [MinIO console](http://localhost:9001) |

**Prototype notes.** These steps follow the checked-in scripts and configuration. The repo has no committed pnpm lockfile, so the first install can resolve different dependency versions. PDF export uses Puppeteer and needs a working Chromium installation. The editor queues exports and shows a job ID. Check `GET /api/v1/exports/:id` with your workspace access token to see the stored job status. Template, data source, and workflow routes have scaffolding in the API, while their dashboard entries are placeholders.

## Repository map

| Path | Responsibility |
| --- | --- |
| [`apps/web`](apps/web) | Next.js dashboard, slide editor, and sign-in screens |
| [`services/api`](services/api) | Fastify routes, Ollama calls, and Prisma persistence |
| [`services/worker`](services/worker) | BullMQ jobs, export rendering, and storage |
| [`packages/cdm`](packages/cdm) | Shared document types and Zod schemas |
| [`packages/layout`](packages/layout) | Slide layout selection |
| [`packages/export`](packages/export) | PDF, PPTX, and chart rendering |

## Design notes

- [System architecture](docs/deliverables/02-system-architecture.md)
- [AI orchestration and prompt design](docs/deliverables/05-ai-orchestration.md)
- [Layout engine and rendering](docs/deliverables/06-layout-engine-rendering.md)
- [API specification](docs/deliverables/04-api-specification.yaml)

The [design collection](docs/deliverables) describes the wider project, including planned connectors and collaboration features. The [AI routes](services/api/src/routes/ai.ts), [editor](apps/web/app/editor), and [export worker](services/worker/src/workers/ExportWorker.ts) show the current implementation.

<div align="center">
<sub>✦ &nbsp; A small workshop for turning ideas into slides. &nbsp; ✦</sub>
</div>

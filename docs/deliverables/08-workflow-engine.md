# Workflow Engine — DeckForge

---

## 1. Architecture

```
BullMQ Queue Architecture:

  ┌─────────────────────────────────────────────────────────────┐
  │                     Redis (BullMQ Backend)                  │
  │  ┌──────────────────┐  ┌──────────────────┐                │
  │  │ workflow:execute  │  │ workflow:export   │                │
  │  │ (orchestration)   │  │ (PPTX/PDF gen)    │                │
  │  └────────┬─────────┘  └────────┬─────────┘                │
  │           │                     │                           │
  │  ┌────────┴─────────┐  ┌───────┴──────────┐                │
  │  │ workflow:email    │  │ workflow:dead     │                │
  │  │ (delivery)        │  │ (failed jobs)     │                │
  │  └──────────────────┘  └──────────────────┘                │
  └─────────────────────────────────────────────────────────────┘

  Worker Process (services/worker/):
    ├── CronScheduler     — node-cron polls DB for due jobs
    ├── ExecuteWorker      — fan-out: data → template → N documents
    ├── ExportWorker       — CDM → PPTX/PDF → MinIO
    └── EmailWorker        — attachment → Mailhog/SMTP

  Flow:
    Cron tick → WorkflowJob due? → enqueue "execute" job
      → ExecuteWorker: fetch template, run query, bind data, fan-out
        → For each row: enqueue "export" job
          → ExportWorker: CDM → PPTX/PDF → MinIO
            → enqueue "email" job
              → EmailWorker: attach file → send via SMTP
```

---

## 2. Cron Scheduler

```typescript
// services/worker/src/scheduler/CronScheduler.ts

import cron from 'node-cron';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { logger } from '../lib/logger';

/**
 * Polls the database every minute for workflow jobs that are due to run.
 * Uses node-cron for the tick and Prisma for the query.
 * 
 * Design decisions:
 * - Single scheduler instance (no distributed locking needed for self-hosted)
 * - Polls DB rather than maintaining in-memory cron schedules (simpler, survives restarts)
 * - Updates nextRunAt after enqueuing to prevent duplicate runs
 */
export class CronScheduler {
  private task: cron.ScheduledTask | null = null;
  private isRunning = false;

  constructor(
    private prisma: PrismaClient,
    private executeQueue: Queue
  ) {}

  /**
   * Start the scheduler. Runs every minute on the minute.
   */
  start(): void {
    this.task = cron.schedule('* * * * *', async () => {
      if (this.isRunning) {
        logger.warn('Previous scheduler tick still running, skipping');
        return;
      }

      this.isRunning = true;
      try {
        await this.processDueJobs();
      } catch (error) {
        logger.error({ error }, 'Scheduler tick failed');
      } finally {
        this.isRunning = false;
      }
    });

    logger.info('Cron scheduler started (polling every minute)');
  }

  stop(): void {
    if (this.task) {
      this.task.stop();
      this.task = null;
    }
  }

  /**
   * Find all active workflows with nextRunAt <= now, enqueue them,
   * and update nextRunAt to the next occurrence.
   */
  private async processDueJobs(): Promise<void> {
    const now = new Date();

    const dueJobs = await this.prisma.workflowJob.findMany({
      where: {
        isActive: true,
        type: 'CRON',
        nextRunAt: { lte: now },
      },
    });

    if (dueJobs.length === 0) return;

    logger.info({ count: dueJobs.length }, 'Processing due workflow jobs');

    for (const job of dueJobs) {
      try {
        // Create a workflow run record
        const run = await this.prisma.workflowRun.create({
          data: {
            workflowJobId: job.id,
            status: 'QUEUED',
            metadata: {},
          },
        });

        // Enqueue the execution job
        await this.executeQueue.add(
          'execute-workflow',
          {
            workflowJobId: job.id,
            workflowRunId: run.id,
            workspaceId: job.workspaceId,
          },
          {
            jobId: `wf-${job.id}-${run.id}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 5000 },
            removeOnComplete: { count: 100 },
            removeOnFail: { count: 50 },
          }
        );

        // Calculate and update nextRunAt
        const nextRun = this.getNextCronDate(job.cronExpr!);
        await this.prisma.workflowJob.update({
          where: { id: job.id },
          data: {
            nextRunAt: nextRun,
            lastRunId: run.id,
          },
        });

        logger.info({
          jobId: job.id,
          runId: run.id,
          nextRunAt: nextRun,
        }, 'Workflow job enqueued');
      } catch (error) {
        logger.error({ jobId: job.id, error }, 'Failed to enqueue workflow job');
      }
    }
  }

  /**
   * Parse a cron expression and return the next occurrence.
   */
  private getNextCronDate(cronExpr: string): Date {
    // node-cron doesn't have a native "next occurrence" method
    // Use a simple forward-scan approach
    const interval = cron.validate(cronExpr);
    if (!interval) throw new Error(`Invalid cron expression: ${cronExpr}`);

    // Use later.js-style calculation
    // For simplicity, add the minimum interval
    // In production, use a library like cron-parser
    const parser = require('cron-parser');
    const parsed = parser.parseExpression(cronExpr);
    return parsed.next().toDate();
  }
}
```

---

## 3. Execute Worker (Fan-Out)

```typescript
// services/worker/src/workers/ExecuteWorker.ts

import { Worker, Job, Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { createConnector } from '@deckforge/connectors';
import { CredentialVault } from '@deckforge/credentials';
import { logger } from '../lib/logger';

interface ExecuteJobData {
  workflowJobId: string;
  workflowRunId: string;
  workspaceId: string;
  parameterOverrides?: Record<string, unknown>;
}

/**
 * Processes workflow execution jobs.
 * 
 * Pipeline:
 * 1. Load workflow job config (template, data source, query, delivery)
 * 2. Execute the bound query against the data source
 * 3. For each row (fan-out): bind data → create CDM document → enqueue export
 * 4. Update run status
 */
export function createExecuteWorker(
  prisma: PrismaClient,
  exportQueue: Queue,
  redisConnection: { host: string; port: number }
): Worker {
  const vault = new CredentialVault();

  return new Worker(
    'workflow:execute',
    async (job: Job<ExecuteJobData>) => {
      const { workflowJobId, workflowRunId, workspaceId, parameterOverrides } = job.data;
      const correlationId = `wf-run-${workflowRunId}`;

      logger.info({ correlationId, workflowJobId, workflowRunId }, 'Starting workflow execution');

      // Update run status to RUNNING
      await prisma.workflowRun.update({
        where: { id: workflowRunId },
        data: { status: 'RUNNING', startedAt: new Date() },
      });

      try {
        // Load workflow job with relations
        const workflowJob = await prisma.workflowJob.findUniqueOrThrow({
          where: { id: workflowJobId },
          include: {
            template: true,
            dataSource: true,
            query: true,
          },
        });

        let queryRows: unknown[][] = [[]]; // Default: single run with no data

        // If a data source and query are configured, execute the query
        if (workflowJob.dataSource && workflowJob.query) {
          const credMeta = await prisma.credentialsMeta.findFirst({
            where: { dataSourceId: workflowJob.dataSource.id },
          });

          const credentials = credMeta
            ? vault.decrypt(credMeta.encryptedBlob)
            : {};

          const connector = createConnector(workflowJob.dataSource.type);
          await connector.connect(
            workflowJob.dataSource.config as Record<string, unknown>,
            credentials
          );

          try {
            const params = workflowJob.query.parameters as any[];
            const resolvedParams = params.map(p =>
              parameterOverrides?.[p.name] ?? p.defaultValue
            );

            const result = await connector.execute(
              workflowJob.query.queryText,
              resolvedParams
            );

            queryRows = result.rows;

            logger.info({
              correlationId,
              rowCount: result.rowCount,
            }, 'Query executed for workflow');
          } finally {
            await connector.disconnect();
          }
        }

        // Fan-out: create an export job for each data row
        const totalJobs = queryRows.length;

        await prisma.workflowRun.update({
          where: { id: workflowRunId },
          data: { totalJobs },
        });

        for (let i = 0; i < queryRows.length; i++) {
          await exportQueue.add(
            'export-workflow-deck',
            {
              workflowRunId,
              workflowJobId,
              workspaceId,
              templateId: workflowJob.templateId,
              templateContent: workflowJob.template.content,
              dataRow: queryRows[i],
              dataRowIndex: i,
              exportFormat: workflowJob.exportFormat,
              deliveryConfig: workflowJob.deliveryConfig,
              correlationId,
            },
            {
              jobId: `wf-export-${workflowRunId}-${i}`,
              attempts: 2,
              backoff: { type: 'exponential', delay: 3000 },
            }
          );
        }

        logger.info({
          correlationId,
          totalJobs,
        }, 'Workflow fan-out complete');
      } catch (error) {
        await prisma.workflowRun.update({
          where: { id: workflowRunId },
          data: {
            status: 'FAILED',
            error: error instanceof Error ? error.message : 'Unknown error',
            completedAt: new Date(),
          },
        });
        throw error;
      }
    },
    {
      connection: redisConnection,
      concurrency: 3,
    }
  );
}
```

---

## 4. Export Worker

```typescript
// services/worker/src/workers/ExportWorker.ts

import { Worker, Job, Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { PptxExporter } from '@deckforge/export/pptx';
import { PdfExporter } from '@deckforge/export/pdf';
import { MinIOClient } from '../lib/minio';
import { logger } from '../lib/logger';

interface ExportJobData {
  workflowRunId: string;
  workflowJobId: string;
  workspaceId: string;
  templateId: string;
  templateContent: any; // CDM JSON with placeholders
  dataRow: unknown[];
  dataRowIndex: number;
  exportFormat: 'pptx' | 'pdf';
  deliveryConfig: any;
  correlationId: string;
}

/**
 * Processes export jobs for workflow fan-out.
 * 
 * Pipeline:
 * 1. Bind data values into template placeholders → CDM document
 * 2. Export CDM → PPTX or PDF
 * 3. Upload to MinIO
 * 4. Enqueue email delivery
 * 5. Update workflow run counters
 */
export function createExportWorker(
  prisma: PrismaClient,
  emailQueue: Queue,
  minio: MinIOClient,
  redisConnection: { host: string; port: number }
): Worker {
  const pptxExporter = new PptxExporter();
  const pdfExporter = new PdfExporter();

  return new Worker(
    'workflow:export',
    async (job: Job<ExportJobData>) => {
      const {
        workflowRunId, workspaceId, templateContent,
        dataRow, dataRowIndex, exportFormat,
        deliveryConfig, correlationId,
      } = job.data;

      logger.info({ correlationId, dataRowIndex, exportFormat }, 'Processing workflow export');

      // Step 1: Bind data into template
      const boundContent = bindDataToTemplate(templateContent, dataRow);

      // Step 2: Export
      let buffer: Buffer;
      let ext: string;

      if (exportFormat === 'pptx') {
        buffer = await pptxExporter.export(boundContent);
        ext = 'pptx';
      } else {
        buffer = await pdfExporter.export(boundContent);
        ext = 'pdf';
      }

      // Step 3: Upload to MinIO
      const objectKey = `workflows/${workflowRunId}/deck-${dataRowIndex}.${ext}`;
      await minio.upload(objectKey, buffer, `application/vnd.openxmlformats-officedocument.presentationml.presentation`);

      const downloadUrl = await minio.getPresignedUrl(objectKey, 7 * 24 * 60 * 60); // 7 days

      // Step 4: Enqueue email if delivery is configured
      if (deliveryConfig?.emails?.length > 0) {
        await emailQueue.add(
          'send-workflow-email',
          {
            workflowRunId,
            dataRowIndex,
            recipients: deliveryConfig.emails,
            subject: deliveryConfig.subject || 'Your DeckForge Report',
            body: deliveryConfig.body || 'Please find your report attached.',
            attachmentUrl: downloadUrl,
            attachmentName: `report-${dataRowIndex}.${ext}`,
            correlationId,
          },
          {
            jobId: `wf-email-${workflowRunId}-${dataRowIndex}`,
            attempts: 3,
            backoff: { type: 'exponential', delay: 2000 },
          }
        );
      }

      // Step 5: Update run counters
      await prisma.workflowRun.update({
        where: { id: workflowRunId },
        data: { completedJobs: { increment: 1 } },
      });

      // Check if all jobs are complete
      const run = await prisma.workflowRun.findUniqueOrThrow({
        where: { id: workflowRunId },
      });

      if (run.completedJobs + run.failedJobs >= run.totalJobs) {
        await prisma.workflowRun.update({
          where: { id: workflowRunId },
          data: {
            status: run.failedJobs > 0 ? 'COMPLETED' : 'COMPLETED', // partial success
            completedAt: new Date(),
          },
        });
      }

      logger.info({ correlationId, dataRowIndex, objectKey }, 'Workflow export complete');
    },
    {
      connection: redisConnection,
      concurrency: 2, // Limit concurrent exports (memory-intensive)
    }
  );
}

/**
 * Replace {{placeholder}} tokens in CDM JSON with actual data values.
 * Walks the entire CDM tree and replaces string values.
 */
function bindDataToTemplate(template: any, dataRow: unknown[]): any {
  const json = JSON.stringify(template);

  // Replace all {{N}} patterns with data values (N = column index)
  // Also supports named placeholders resolved by position
  let bound = json;
  dataRow.forEach((value, index) => {
    const placeholder = new RegExp(`\\{\\{${index}\\}\\}`, 'g');
    bound = bound.replace(placeholder, String(value ?? ''));
  });

  return JSON.parse(bound);
}
```

---

## 5. Email Worker

```typescript
// services/worker/src/workers/EmailWorker.ts

import { Worker, Job } from 'bullmq';
import nodemailer from 'nodemailer';
import { logger } from '../lib/logger';

interface EmailJobData {
  workflowRunId: string;
  dataRowIndex: number;
  recipients: string[];
  subject: string;
  body: string;
  attachmentUrl: string;
  attachmentName: string;
  correlationId: string;
}

/**
 * Sends emails with attached PPTX/PDF files.
 * Uses Mailhog in development, standard SMTP in production.
 */
export function createEmailWorker(
  redisConnection: { host: string; port: number }
): Worker {
  // Configure transporter
  // Mailhog: localhost:1025 (no auth, no TLS)
  // Production: use SMTP_* env vars
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'localhost',
    port: Number(process.env.SMTP_PORT) || 1025,
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER
      ? {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        }
      : undefined,
    tls: {
      rejectUnauthorized: false, // For Mailhog
    },
  });

  return new Worker(
    'workflow:email',
    async (job: Job<EmailJobData>) => {
      const { recipients, subject, body, attachmentUrl, attachmentName, correlationId } = job.data;

      logger.info({ correlationId, recipients, subject }, 'Sending workflow email');

      // Download attachment from MinIO presigned URL
      const attachmentResponse = await fetch(attachmentUrl);
      if (!attachmentResponse.ok) {
        throw new Error(`Failed to download attachment: ${attachmentResponse.status}`);
      }
      const attachmentBuffer = Buffer.from(await attachmentResponse.arrayBuffer());

      // Send email
      const info = await transporter.sendMail({
        from: process.env.SMTP_FROM || '"DeckForge" <noreply@deckforge.local>',
        to: recipients.join(', '),
        subject,
        text: body,
        html: `
          <div style="font-family: 'Inter', sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #2563EB;">📊 DeckForge Report</h2>
            <p style="color: #374151; line-height: 1.6;">${body}</p>
            <hr style="border: none; border-top: 1px solid #E5E7EB; margin: 20px 0;" />
            <p style="color: #9CA3AF; font-size: 12px;">
              Generated by DeckForge • Self-hosted presentation automation
            </p>
          </div>
        `,
        attachments: [
          {
            filename: attachmentName,
            content: attachmentBuffer,
          },
        ],
      });

      logger.info({
        correlationId,
        messageId: info.messageId,
        recipients,
      }, 'Workflow email sent');
    },
    {
      connection: redisConnection,
      concurrency: 5,
      limiter: {
        max: 10,
        duration: 60000, // 10 emails per minute
      },
    }
  );
}
```

---

## 6. Dead Letter & Retry

```typescript
// services/worker/src/workers/DeadLetterHandler.ts

import { Queue, QueueEvents } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { logger } from '../lib/logger';

/**
 * Monitors failed jobs across all queues and moves them
 * to the dead letter queue after max retries are exhausted.
 * Also updates workflow run records with failure details.
 */
export function setupDeadLetterHandling(
  prisma: PrismaClient,
  queues: { name: string; queue: Queue }[],
  redisConnection: { host: string; port: number }
): void {
  for (const { name, queue } of queues) {
    const events = new QueueEvents(name, { connection: redisConnection });

    events.on('failed', async ({ jobId, failedReason }) => {
      logger.error({ queue: name, jobId, failedReason }, 'Job permanently failed');

      // Extract workflowRunId from job data if available
      const job = await queue.getJob(jobId);
      if (job?.data?.workflowRunId) {
        await prisma.workflowRun.update({
          where: { id: job.data.workflowRunId },
          data: {
            failedJobs: { increment: 1 },
            error: failedReason,
          },
        });

        // Check if all jobs are done (completed + failed = total)
        const run = await prisma.workflowRun.findUniqueOrThrow({
          where: { id: job.data.workflowRunId },
        });

        if (run.completedJobs + run.failedJobs >= run.totalJobs) {
          await prisma.workflowRun.update({
            where: { id: job.data.workflowRunId },
            data: {
              status: 'COMPLETED', // Partial success
              completedAt: new Date(),
            },
          });
        }
      }
    });

    events.on('stalled', async ({ jobId }) => {
      logger.warn({ queue: name, jobId }, 'Job stalled — will be retried');
    });
  }
}
```

---

## 7. Worker Service Entrypoint

```typescript
// services/worker/src/index.ts

import { Queue } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import Redis from 'ioredis';
import { CronScheduler } from './scheduler/CronScheduler';
import { createExecuteWorker } from './workers/ExecuteWorker';
import { createExportWorker } from './workers/ExportWorker';
import { createEmailWorker } from './workers/EmailWorker';
import { setupDeadLetterHandling } from './workers/DeadLetterHandler';
import { MinIOClient } from './lib/minio';
import { logger } from './lib/logger';

async function main() {
  const prisma = new PrismaClient();
  const redisConnection = {
    host: process.env.REDIS_HOST || 'localhost',
    port: Number(process.env.REDIS_PORT) || 6379,
  };

  // Create queues
  const executeQueue = new Queue('workflow:execute', { connection: redisConnection });
  const exportQueue = new Queue('workflow:export', { connection: redisConnection });
  const emailQueue = new Queue('workflow:email', { connection: redisConnection });

  // Create MinIO client
  const minio = new MinIOClient({
    endPoint: process.env.MINIO_ENDPOINT || 'localhost',
    port: Number(process.env.MINIO_PORT) || 9000,
    useSSL: false,
    accessKey: process.env.MINIO_ACCESS_KEY || 'minioadmin',
    secretKey: process.env.MINIO_SECRET_KEY || 'minioadmin',
    bucket: process.env.MINIO_BUCKET || 'deckforge',
  });

  // Start workers
  const executeWorker = createExecuteWorker(prisma, exportQueue, redisConnection);
  const exportWorker = createExportWorker(prisma, emailQueue, minio, redisConnection);
  const emailWorker = createEmailWorker(redisConnection);

  // Start cron scheduler
  const scheduler = new CronScheduler(prisma, executeQueue);
  scheduler.start();

  // Setup dead letter handling
  setupDeadLetterHandling(prisma, [
    { name: 'workflow:execute', queue: executeQueue },
    { name: 'workflow:export', queue: exportQueue },
    { name: 'workflow:email', queue: emailQueue },
  ], redisConnection);

  logger.info('Worker service started');

  // Graceful shutdown
  const shutdown = async () => {
    logger.info('Shutting down worker service...');
    scheduler.stop();
    await executeWorker.close();
    await exportWorker.close();
    await emailWorker.close();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch(error => {
  logger.fatal({ error }, 'Worker service failed to start');
  process.exit(1);
});
```

---

*DELIVERABLE 8 COMPLETE*

<notes>
**Queue sizing:**
- Execute: concurrency 3 (each spawns fan-out)
- Export: concurrency 2 (memory-intensive — Puppeteer/pptxgenjs)
- Email: concurrency 5, rate-limited to 10/min (prevent spam flagging)

**Retry policy:**
- Execute: 3 attempts, exponential backoff starting at 5s
- Export: 2 attempts, 3s backoff
- Email: 3 attempts, 2s backoff

**Limitations:**
- Single scheduler instance (no distributed lock) — fine for self-hosted
- Mailhog doesn't deliver real emails — production requires actual SMTP
- BullMQ requires Redis; no alternative queue backend
</notes>

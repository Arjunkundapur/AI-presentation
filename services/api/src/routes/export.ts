import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { authMiddleware } from '../middleware/auth';
import { requirePermission } from '../middleware/rbac';

export async function exportRoutes(app: FastifyInstance, prisma: PrismaClient, exportQueue: Queue) {
    // ─── Request Export ───
    app.post(
        '/api/v1/documents/:id/export',
        { preHandler: [authMiddleware, requirePermission('document:export')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const { format } = request.body as any;

            if (!['pptx', 'pdf'].includes(format)) {
                return reply.status(400).send({ error: 'VALIDATION', message: 'Format must be pptx or pdf' });
            }

            const doc = await prisma.document.findFirst({
                where: { id, workspaceId: request.user.workspaceId },
            });
            if (!doc) return reply.status(404).send({ error: 'NOT_FOUND' });

            const job = await prisma.exportJob.create({
                data: {
                    documentId: id,
                    format: format.toUpperCase(),
                    status: 'QUEUED',
                },
            });

            await exportQueue.add('export-document', {
                exportJobId: job.id,
                documentId: id,
                format,
                content: doc.content,
            }, {
                jobId: `export-${job.id}`,
                attempts: 2,
                backoff: { type: 'exponential', delay: 3000 },
            });

            return reply.status(202).send({ exportJobId: job.id, status: 'QUEUED' });
        },
    );

    // ─── Get Export Status ───
    app.get(
        '/api/v1/exports/:id',
        { preHandler: [authMiddleware] },
        async (request, reply) => {
            const { id } = request.params as any;
            const job = await prisma.exportJob.findUnique({ where: { id } });
            if (!job) return reply.status(404).send({ error: 'NOT_FOUND' });
            return reply.send(job);
        },
    );
}

import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { Queue } from 'bullmq';
import { authMiddleware } from '../middleware/auth';
import { requirePermission } from '../middleware/rbac';

export async function workflowRoutes(app: FastifyInstance, prisma: PrismaClient, executeQueue: Queue) {
    app.get('/api/v1/workflows', { preHandler: [authMiddleware] }, async (request, reply) => {
        const jobs = await prisma.workflowJob.findMany({
            where: { workspaceId: request.user.workspaceId },
            orderBy: { createdAt: 'desc' },
            include: { template: { select: { name: true } }, runs: { take: 5, orderBy: { createdAt: 'desc' } } },
        });
        return reply.send({ data: jobs });
    });

    app.post(
        '/api/v1/workflows',
        { preHandler: [authMiddleware, requirePermission('workflow:manage')] },
        async (request, reply) => {
            const { name, type, cronExpr, templateId, dataSourceId, queryId, exportFormat, deliveryConfig } = request.body as any;
            if (!name || !templateId) return reply.status(400).send({ error: 'VALIDATION', message: 'name and templateId required' });

            const job = await prisma.workflowJob.create({
                data: {
                    name, type: type || 'MANUAL', cronExpr, templateId,
                    dataSourceId, queryId, exportFormat: exportFormat || 'pptx',
                    deliveryConfig, workspaceId: request.user.workspaceId,
                },
            });
            return reply.status(201).send(job);
        },
    );

    // ─── Trigger Manual Run ───
    app.post(
        '/api/v1/workflows/:id/run',
        { preHandler: [authMiddleware, requirePermission('workflow:manage')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const job = await prisma.workflowJob.findFirst({ where: { id, workspaceId: request.user.workspaceId } });
            if (!job) return reply.status(404).send({ error: 'NOT_FOUND' });

            const run = await prisma.workflowRun.create({
                data: { workflowJobId: id, status: 'QUEUED' },
            });

            await executeQueue.add('execute-workflow', {
                workflowJobId: id, workflowRunId: run.id, workspaceId: request.user.workspaceId,
            }, {
                jobId: `wf-${id}-${run.id}`, attempts: 3,
                backoff: { type: 'exponential', delay: 5000 },
            });

            return reply.status(202).send({ runId: run.id, status: 'QUEUED' });
        },
    );

    app.delete(
        '/api/v1/workflows/:id',
        { preHandler: [authMiddleware, requirePermission('workflow:manage')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const existing = await prisma.workflowJob.findFirst({ where: { id, workspaceId: request.user.workspaceId } });
            if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });
            await prisma.workflowJob.delete({ where: { id } });
            return reply.status(204).send();
        },
    );
}

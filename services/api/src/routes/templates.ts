import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { authMiddleware } from '../middleware/auth';
import { requirePermission } from '../middleware/rbac';

export async function templateRoutes(app: FastifyInstance, prisma: PrismaClient) {
    app.get('/api/v1/templates', { preHandler: [authMiddleware] }, async (request, reply) => {
        const templates = await prisma.template.findMany({
            where: { workspaceId: request.user.workspaceId },
            orderBy: { updatedAt: 'desc' },
            select: { id: true, name: true, description: true, thumbnail: true, isPublic: true, createdAt: true },
        });
        return reply.send({ data: templates });
    });

    app.get('/api/v1/templates/:id', { preHandler: [authMiddleware] }, async (request, reply) => {
        const { id } = request.params as any;
        const template = await prisma.template.findFirst({
            where: { id, workspaceId: request.user.workspaceId },
        });
        if (!template) return reply.status(404).send({ error: 'NOT_FOUND' });
        return reply.send(template);
    });

    app.post(
        '/api/v1/templates',
        { preHandler: [authMiddleware, requirePermission('template:manage')] },
        async (request, reply) => {
            const { name, description, content, isPublic } = request.body as any;
            if (!name || !content) return reply.status(400).send({ error: 'VALIDATION', message: 'Name and content required' });
            const template = await prisma.template.create({
                data: { name, description, content, isPublic: isPublic ?? false, workspaceId: request.user.workspaceId },
            });
            return reply.status(201).send(template);
        },
    );

    app.put(
        '/api/v1/templates/:id',
        { preHandler: [authMiddleware, requirePermission('template:manage')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const { name, description, content, isPublic } = request.body as any;
            const existing = await prisma.template.findFirst({ where: { id, workspaceId: request.user.workspaceId } });
            if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });
            const updated = await prisma.template.update({
                where: { id },
                data: { ...(name && { name }), ...(description !== undefined && { description }), ...(content && { content }), ...(isPublic !== undefined && { isPublic }) },
            });
            return reply.send(updated);
        },
    );

    app.delete(
        '/api/v1/templates/:id',
        { preHandler: [authMiddleware, requirePermission('template:manage')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const existing = await prisma.template.findFirst({ where: { id, workspaceId: request.user.workspaceId } });
            if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });
            await prisma.template.delete({ where: { id } });
            return reply.status(204).send();
        },
    );
}

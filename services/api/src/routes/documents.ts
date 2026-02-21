import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { createEmptyDocument, CDMDocumentSchema } from '@deckforge/cdm';
import { authMiddleware } from '../middleware/auth';
import { requirePermission } from '../middleware/rbac';
import { logAuditEvent } from '../lib/auditLog';

export async function documentRoutes(app: FastifyInstance, prisma: PrismaClient) {
    // ─── List Documents ───
    app.get('/api/v1/documents', { preHandler: [authMiddleware] }, async (request, reply) => {
        const { workspaceId } = request.user;
        const { page = 1, limit = 20, folderId, search } = request.query as any;

        const where: any = { workspaceId };
        if (folderId) where.folderId = folderId;
        if (search) where.title = { contains: search, mode: 'insensitive' };

        const [docs, total] = await Promise.all([
            prisma.document.findMany({
                where,
                orderBy: { updatedAt: 'desc' },
                skip: (Number(page) - 1) * Number(limit),
                take: Number(limit),
                select: {
                    id: true, title: true, currentVersion: true,
                    createdAt: true, updatedAt: true, folderId: true,
                },
            }),
            prisma.document.count({ where }),
        ]);

        return reply.send({
            data: docs,
            pagination: {
                page: Number(page), limit: Number(limit),
                total, totalPages: Math.ceil(total / Number(limit)),
            },
        });
    });

    // ─── Get Document ───
    app.get('/api/v1/documents/:id', { preHandler: [authMiddleware] }, async (request, reply) => {
        const { id } = request.params as any;
        const doc = await prisma.document.findFirst({
            where: { id, workspaceId: request.user.workspaceId },
        });
        if (!doc) return reply.status(404).send({ error: 'NOT_FOUND', message: 'Document not found' });
        return reply.send(doc);
    });

    // ─── Create Document ───
    app.post(
        '/api/v1/documents',
        { preHandler: [authMiddleware, requirePermission('document:create')] },
        async (request, reply) => {
            const { title, folderId, templateId } = request.body as any;
            if (!title) return reply.status(400).send({ error: 'VALIDATION', message: 'Title is required' });

            let content: any;
            if (templateId) {
                const template = await prisma.template.findFirst({
                    where: { id: templateId, workspaceId: request.user.workspaceId },
                });
                if (!template) return reply.status(404).send({ error: 'NOT_FOUND', message: 'Template not found' });
                content = template.content;
            } else {
                content = createEmptyDocument(title);
            }

            const doc = await prisma.document.create({
                data: {
                    title,
                    content,
                    workspaceId: request.user.workspaceId,
                    createdById: request.user.sub,
                    folderId: folderId || null,
                    templateId: templateId || null,
                },
            });

            await logAuditEvent(prisma, {
                workspaceId: request.user.workspaceId,
                userId: request.user.sub,
                action: 'document.create',
                resourceType: 'Document',
                resourceId: doc.id,
            });

            return reply.status(201).send(doc);
        },
    );

    // ─── Update Document ───
    app.put(
        '/api/v1/documents/:id',
        { preHandler: [authMiddleware, requirePermission('document:edit')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const { title, content } = request.body as any;

            const existing = await prisma.document.findFirst({
                where: { id, workspaceId: request.user.workspaceId },
            });
            if (!existing) return reply.status(404).send({ error: 'NOT_FOUND', message: 'Document not found' });

            // Validate CDM structure if content is provided
            if (content) {
                const validation = CDMDocumentSchema.safeParse(content);
                if (!validation.success) {
                    return reply.status(400).send({
                        error: 'VALIDATION', message: 'Invalid CDM structure',
                        details: validation.error.issues,
                    });
                }
            }

            // Create snapshot before updating
            await prisma.snapshot.create({
                data: {
                    documentId: id,
                    version: existing.currentVersion,
                    content: existing.content as any,
                    createdById: request.user.sub,
                },
            });

            const updated = await prisma.document.update({
                where: { id },
                data: {
                    ...(title && { title }),
                    ...(content && { content }),
                    currentVersion: { increment: 1 },
                },
            });

            return reply.send(updated);
        },
    );

    // ─── Delete Document ───
    app.delete(
        '/api/v1/documents/:id',
        { preHandler: [authMiddleware, requirePermission('document:delete')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const existing = await prisma.document.findFirst({
                where: { id, workspaceId: request.user.workspaceId },
            });
            if (!existing) return reply.status(404).send({ error: 'NOT_FOUND', message: 'Document not found' });
            await prisma.document.delete({ where: { id } });

            await logAuditEvent(prisma, {
                workspaceId: request.user.workspaceId,
                userId: request.user.sub,
                action: 'document.delete',
                resourceType: 'Document',
                resourceId: id,
            });

            return reply.status(204).send();
        },
    );
}

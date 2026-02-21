import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { authMiddleware } from '../middleware/auth';
import { requirePermission } from '../middleware/rbac';
import { CredentialVault } from '../lib/credentialVault';

export async function dataSourceRoutes(app: FastifyInstance, prisma: PrismaClient) {
    const vault = new CredentialVault();

    app.get('/api/v1/data-sources', { preHandler: [authMiddleware] }, async (request, reply) => {
        const sources = await prisma.dataSource.findMany({
            where: { workspaceId: request.user.workspaceId },
            select: { id: true, name: true, type: true, createdAt: true, updatedAt: true },
        });
        return reply.send({ data: sources });
    });

    app.post(
        '/api/v1/data-sources',
        { preHandler: [authMiddleware, requirePermission('datasource:manage')] },
        async (request, reply) => {
            const { name, type, config, credentials } = request.body as any;
            if (!name || !type || !config) {
                return reply.status(400).send({ error: 'VALIDATION', message: 'name, type, config required' });
            }

            const source = await prisma.dataSource.create({
                data: { name, type, config, workspaceId: request.user.workspaceId },
            });

            if (credentials) {
                const encrypted = vault.encrypt(credentials);
                await prisma.credentialsMeta.create({
                    data: { dataSourceId: source.id, encryptedBlob: encrypted },
                });
            }

            return reply.status(201).send(source);
        },
    );

    app.delete(
        '/api/v1/data-sources/:id',
        { preHandler: [authMiddleware, requirePermission('datasource:manage')] },
        async (request, reply) => {
            const { id } = request.params as any;
            const existing = await prisma.dataSource.findFirst({ where: { id, workspaceId: request.user.workspaceId } });
            if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });
            await prisma.dataSource.delete({ where: { id } });
            return reply.status(204).send();
        },
    );
}

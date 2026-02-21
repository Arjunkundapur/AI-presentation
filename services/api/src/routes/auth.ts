import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { signAccessToken, signRefreshToken, verifyToken } from '../lib/jwt';
import { logger } from '../lib/logger';

export async function authRoutes(app: FastifyInstance, prisma: PrismaClient) {
    // ─── Register ───
    app.post('/api/v1/auth/register', async (request, reply) => {
        const { email, password, displayName, workspaceName } = request.body as any;

        if (!email || !password || !displayName || !workspaceName) {
            return reply.status(400).send({ error: 'VALIDATION', message: 'All fields required' });
        }

        const existing = await prisma.user.findUnique({ where: { email } });
        if (existing) {
            return reply.status(409).send({ error: 'CONFLICT', message: 'Email already registered' });
        }

        const passwordHash = await bcrypt.hash(password, 12);
        const slug = workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

        const user = await prisma.user.create({
            data: { email, passwordHash, displayName },
        });

        const workspace = await prisma.workspace.create({
            data: {
                name: workspaceName,
                slug: `${slug}-${crypto.randomUUID().slice(0, 8)}`,
                memberships: {
                    create: { userId: user.id, role: 'OWNER' },
                },
            },
        });

        const accessToken = signAccessToken({ sub: user.id, workspaceId: workspace.id, role: 'OWNER' });
        const refreshToken = signRefreshToken({ sub: user.id, workspaceId: workspace.id, role: 'OWNER' });

        await prisma.refreshToken.create({
            data: {
                token: crypto.createHash('sha256').update(refreshToken).digest('hex'),
                userId: user.id,
                expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            },
        });

        logger.info({ userId: user.id, workspaceId: workspace.id }, 'User registered');

        return reply.status(201).send({
            accessToken,
            refreshToken,
            user: { id: user.id, email: user.email, displayName: user.displayName },
            workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
        });
    });

    // ─── Login ───
    app.post('/api/v1/auth/login', async (request, reply) => {
        const { email, password } = request.body as any;
        if (!email || !password) {
            return reply.status(400).send({ error: 'VALIDATION', message: 'Email and password required' });
        }

        const user = await prisma.user.findUnique({
            where: { email },
            include: { memberships: { include: { workspace: true } } },
        });

        if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
            return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Invalid credentials' });
        }

        const membership = user.memberships[0];
        if (!membership) {
            return reply.status(403).send({ error: 'FORBIDDEN', message: 'No workspace membership' });
        }

        const accessToken = signAccessToken({
            sub: user.id,
            workspaceId: membership.workspaceId,
            role: membership.role,
        });
        const refreshToken = signRefreshToken({
            sub: user.id,
            workspaceId: membership.workspaceId,
            role: membership.role,
        });

        await prisma.refreshToken.create({
            data: {
                token: crypto.createHash('sha256').update(refreshToken).digest('hex'),
                userId: user.id,
                expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
            },
        });

        return reply.send({
            accessToken,
            refreshToken,
            user: { id: user.id, email: user.email, displayName: user.displayName },
            workspace: { id: membership.workspaceId, name: membership.workspace.name },
        });
    });

    // ─── Refresh ───
    app.post('/api/v1/auth/refresh', async (request, reply) => {
        const { refreshToken: token } = request.body as any;
        if (!token) return reply.status(400).send({ error: 'VALIDATION', message: 'Missing refresh token' });

        try {
            const payload = verifyToken(token);
            const hashedToken = crypto.createHash('sha256').update(token).digest('hex');
            const stored = await prisma.refreshToken.findFirst({
                where: { token: hashedToken, revoked: false },
            });

            if (!stored) {
                return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Invalid refresh token' });
            }

            // Revoke old token
            await prisma.refreshToken.update({ where: { id: stored.id }, data: { revoked: true } });

            // Issue new pair
            const accessToken = signAccessToken({
                sub: payload.sub,
                workspaceId: payload.workspaceId,
                role: payload.role,
            });
            const newRefreshToken = signRefreshToken({
                sub: payload.sub,
                workspaceId: payload.workspaceId,
                role: payload.role,
            });

            await prisma.refreshToken.create({
                data: {
                    token: crypto.createHash('sha256').update(newRefreshToken).digest('hex'),
                    userId: payload.sub,
                    expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                },
            });

            return reply.send({ accessToken, refreshToken: newRefreshToken });
        } catch {
            return reply.status(401).send({ error: 'UNAUTHORIZED', message: 'Invalid refresh token' });
        }
    });
}

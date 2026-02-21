import { FastifyRequest, FastifyReply } from 'fastify';
import { verifyToken, TokenPayload } from '../lib/jwt';
import { logger } from '../lib/logger';

declare module 'fastify' {
    interface FastifyRequest {
        user: TokenPayload;
        correlationId: string;
    }
}

export async function authMiddleware(request: FastifyRequest, reply: FastifyReply) {
    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
        return reply.status(401).send({
            error: 'UNAUTHORIZED',
            message: 'Missing or invalid Authorization header',
        });
    }

    try {
        const token = header.slice(7);
        const payload = verifyToken(token);
        if (payload.type !== 'access') {
            return reply.status(401).send({
                error: 'UNAUTHORIZED',
                message: 'Invalid token type',
            });
        }
        request.user = payload;
    } catch (error) {
        logger.warn({ error }, 'Auth token verification failed');
        return reply.status(401).send({
            error: 'UNAUTHORIZED',
            message: 'Token expired or invalid',
        });
    }
}

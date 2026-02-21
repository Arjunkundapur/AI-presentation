import { FastifyInstance } from 'fastify';
import crypto from 'node:crypto';

export function registerCorrelationId(app: FastifyInstance) {
    app.addHook('onRequest', async (request) => {
        request.correlationId =
            (request.headers['x-correlation-id'] as string) || crypto.randomUUID();
    });

    app.addHook('onSend', async (request, reply) => {
        reply.header('x-correlation-id', request.correlationId);
    });
}

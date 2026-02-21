import { FastifyInstance } from 'fastify';
import { PrismaClient } from '@prisma/client';
import { authMiddleware } from '../middleware/auth';
import { requirePermission } from '../middleware/rbac';
import { OllamaClient } from '../lib/ollamaClient';
import { SYSTEM_PROMPT_GENERATE, SYSTEM_PROMPT_EDIT, SYSTEM_PROMPT_SUGGEST } from '../lib/prompts';
import { logger } from '../lib/logger';

export async function aiRoutes(app: FastifyInstance, prisma: PrismaClient) {
    const ollama = new OllamaClient();

    // ─── Generate Slides ───
    app.post(
        '/api/v1/ai/generate',
        { preHandler: [authMiddleware, requirePermission('ai:generate')] },
        async (request, reply) => {
            const { prompt, slideCount, model } = request.body as any;
            if (!prompt) return reply.status(400).send({ error: 'VALIDATION', message: 'Prompt required' });

            const available = await ollama.isAvailable();
            if (!available) {
                return reply.status(503).send({ error: 'SERVICE_UNAVAILABLE', message: 'Ollama is not available' });
            }

            const userPrompt = `Create a presentation about: "${prompt}". Generate ${slideCount || 5} slides with varied layouts and block types.`;
            const modelName = model || 'mistral';

            try {
                const raw = await ollama.generate(modelName, userPrompt, SYSTEM_PROMPT_GENERATE, 0.7);
                const parsed = JSON.parse(raw);
                return reply.send({ content: parsed, model: modelName });
            } catch (error) {
                logger.error({ error }, 'AI generation failed');
                return reply.status(500).send({ error: 'AI_ERROR', message: 'Failed to generate content' });
            }
        },
    );

    // ─── Edit Slide ───
    app.post(
        '/api/v1/ai/edit',
        { preHandler: [authMiddleware, requirePermission('ai:generate')] },
        async (request, reply) => {
            const { slide, instruction, model } = request.body as any;
            if (!slide || !instruction) return reply.status(400).send({ error: 'VALIDATION', message: 'Slide and instruction required' });

            const userPrompt = `Current slide:\n${JSON.stringify(slide)}\n\nInstruction: ${instruction}`;
            const modelName = model || 'mistral';

            try {
                const raw = await ollama.generate(modelName, userPrompt, SYSTEM_PROMPT_EDIT, 0.4);
                const parsed = JSON.parse(raw);
                return reply.send({ slide: parsed, model: modelName });
            } catch (error) {
                logger.error({ error }, 'AI edit failed');
                return reply.status(500).send({ error: 'AI_ERROR', message: 'Failed to edit slide' });
            }
        },
    );

    // ─── Suggest Outline ───
    app.post(
        '/api/v1/ai/suggest',
        { preHandler: [authMiddleware, requirePermission('ai:generate')] },
        async (request, reply) => {
            const { topic, model } = request.body as any;
            if (!topic) return reply.status(400).send({ error: 'VALIDATION', message: 'Topic required' });

            const modelName = model || 'mistral';
            try {
                const raw = await ollama.generate(modelName, `Suggest a presentation outline for: "${topic}"`, SYSTEM_PROMPT_SUGGEST, 0.8);
                const parsed = JSON.parse(raw);
                return reply.send({ outline: parsed, model: modelName });
            } catch (error) {
                logger.error({ error }, 'AI suggestion failed');
                return reply.status(500).send({ error: 'AI_ERROR', message: 'Failed to generate suggestion' });
            }
        },
    );

    // ─── Available Models ───
    app.get('/api/v1/ai/models', { preHandler: [authMiddleware] }, async (_request, reply) => {
        const models = await ollama.listModels();
        return reply.send({ models });
    });
}

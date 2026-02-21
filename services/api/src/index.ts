import { buildApp } from './app';
import { logger } from './lib/logger';

const PORT = Number(process.env.PORT) || 3001;

async function main() {
    const app = await buildApp();

    await app.listen({ port: PORT, host: '0.0.0.0' });
    logger.info(`🚀 DeckForge API running on http://localhost:${PORT}`);
}

main().catch((error) => {
    logger.fatal({ error }, 'Failed to start API');
    process.exit(1);
});

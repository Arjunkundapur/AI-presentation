import { Worker, Job } from 'bullmq';
import { PrismaClient } from '@prisma/client';
import { PptxExporter, PdfExporter } from '@deckforge/export';
import { MinIOClient } from '../lib/minio';
import { logger } from '../lib/logger';

interface ExportJobData {
    exportJobId: string;
    documentId: string;
    format: 'pptx' | 'pdf';
    content: any;
}

export function createExportWorker(
    prisma: PrismaClient,
    minio: MinIOClient,
    redisConnection: { host: string; port: number },
): Worker {
    const pptxExporter = new PptxExporter();
    const pdfExporter = new PdfExporter();

    return new Worker(
        'workflow:export',
        async (job: Job<ExportJobData>) => {
            const { exportJobId, documentId, format, content } = job.data;

            logger.info({ exportJobId, format }, 'Processing export job');

            await prisma.exportJob.update({
                where: { id: exportJobId },
                data: { status: 'PROCESSING' },
            });

            try {
                let buffer: Buffer;
                let contentType: string;

                if (format === 'pptx') {
                    buffer = await pptxExporter.export(content);
                    contentType = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
                } else {
                    buffer = await pdfExporter.export(content);
                    contentType = 'application/pdf';
                }

                const objectKey = `exports/${documentId}/${exportJobId}.${format}`;
                await minio.upload(objectKey, buffer, contentType);
                const fileUrl = await minio.getPresignedUrl(objectKey, 7 * 24 * 60 * 60);

                await prisma.exportJob.update({
                    where: { id: exportJobId },
                    data: { status: 'COMPLETED', fileUrl, completedAt: new Date() },
                });

                logger.info({ exportJobId, objectKey }, 'Export complete');
            } catch (error) {
                await prisma.exportJob.update({
                    where: { id: exportJobId },
                    data: {
                        status: 'FAILED',
                        error: error instanceof Error ? error.message : 'Unknown error',
                        completedAt: new Date(),
                    },
                });
                throw error;
            }
        },
        {
            connection: redisConnection,
            concurrency: 2,
        },
    );
}

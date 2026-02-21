import { Worker, Job } from 'bullmq';
import nodemailer from 'nodemailer';
import { logger } from '../lib/logger';

interface EmailJobData {
    recipients: string[];
    subject: string;
    body: string;
    attachmentUrl: string;
    attachmentName: string;
}

export function createEmailWorker(
    redisConnection: { host: string; port: number },
): Worker {
    const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST || 'localhost',
        port: Number(process.env.SMTP_PORT) || 1025,
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER
            ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
            : undefined,
        tls: { rejectUnauthorized: false },
    });

    return new Worker(
        'workflow:email',
        async (job: Job<EmailJobData>) => {
            const { recipients, subject, body, attachmentUrl, attachmentName } = job.data;
            logger.info({ recipients, subject }, 'Sending email');

            const attachmentResponse = await fetch(attachmentUrl);
            const attachmentBuffer = Buffer.from(await attachmentResponse.arrayBuffer());

            await transporter.sendMail({
                from: process.env.SMTP_FROM || '"DeckForge" <noreply@deckforge.local>',
                to: recipients.join(', '),
                subject,
                text: body,
                html: `<div style="font-family:Inter,sans-serif;max-width:600px;margin:0 auto"><h2 style="color:#2563EB">📊 DeckForge Report</h2><p style="color:#374151;line-height:1.6">${body}</p></div>`,
                attachments: [{ filename: attachmentName, content: attachmentBuffer }],
            });

            logger.info({ recipients }, 'Email sent');
        },
        {
            connection: redisConnection,
            concurrency: 5,
            limiter: { max: 10, duration: 60000 },
        },
    );
}

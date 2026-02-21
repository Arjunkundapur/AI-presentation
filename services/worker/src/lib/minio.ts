import * as Minio from 'minio';
import { logger } from './logger';

interface MinIOConfig {
    endPoint: string;
    port: number;
    useSSL: boolean;
    accessKey: string;
    secretKey: string;
    bucket: string;
}

export class MinIOClient {
    private client: Minio.Client;
    private bucket: string;

    constructor(config: MinIOConfig) {
        this.bucket = config.bucket;
        this.client = new Minio.Client({
            endPoint: config.endPoint,
            port: config.port,
            useSSL: config.useSSL,
            accessKey: config.accessKey,
            secretKey: config.secretKey,
        });
    }

    async ensureBucket(): Promise<void> {
        const exists = await this.client.bucketExists(this.bucket);
        if (!exists) {
            await this.client.makeBucket(this.bucket);
            logger.info({ bucket: this.bucket }, 'MinIO bucket created');
        }
    }

    async upload(objectName: string, buffer: Buffer, contentType: string): Promise<void> {
        await this.client.putObject(this.bucket, objectName, buffer, buffer.length, {
            'Content-Type': contentType,
        });
        logger.info({ bucket: this.bucket, objectName, size: buffer.length }, 'File uploaded to MinIO');
    }

    async getPresignedUrl(objectName: string, expirySeconds: number): Promise<string> {
        return this.client.presignedGetObject(this.bucket, objectName, expirySeconds);
    }

    async download(objectName: string): Promise<Buffer> {
        const stream = await this.client.getObject(this.bucket, objectName);
        const chunks: Buffer[] = [];
        return new Promise((resolve, reject) => {
            stream.on('data', (chunk) => chunks.push(chunk));
            stream.on('end', () => resolve(Buffer.concat(chunks)));
            stream.on('error', reject);
        });
    }
}

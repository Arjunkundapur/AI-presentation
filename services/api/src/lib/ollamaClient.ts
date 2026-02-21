import { logger } from '../lib/logger';

interface OllamaGenerateRequest {
    model: string;
    prompt: string;
    system?: string;
    format?: 'json';
    stream: false;
    options?: {
        temperature?: number;
        top_p?: number;
        num_predict?: number;
    };
}

interface OllamaGenerateResponse {
    model: string;
    response: string;
    done: boolean;
    total_duration?: number;
}

export class OllamaClient {
    private baseUrl: string;
    private timeout: number;

    constructor() {
        this.baseUrl = process.env.OLLAMA_BASE_URL || 'http://localhost:11434';
        this.timeout = Number(process.env.OLLAMA_TIMEOUT_MS) || 120000;
    }

    async generate(
        model: string,
        prompt: string,
        systemPrompt?: string,
        temperature = 0.7,
    ): Promise<string> {
        const body: OllamaGenerateRequest = {
            model,
            prompt,
            system: systemPrompt,
            format: 'json',
            stream: false,
            options: { temperature, num_predict: 4096 },
        };

        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), this.timeout);

        try {
            const response = await fetch(`${this.baseUrl}/api/generate`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
                signal: controller.signal,
            });

            if (!response.ok) {
                throw new Error(`Ollama responded with ${response.status}: ${await response.text()}`);
            }

            const data = (await response.json()) as OllamaGenerateResponse;
            logger.info(
                { model, durationMs: data.total_duration ? data.total_duration / 1e6 : undefined },
                'Ollama generation complete',
            );
            return data.response;
        } finally {
            clearTimeout(timeoutId);
        }
    }

    async listModels(): Promise<string[]> {
        const response = await fetch(`${this.baseUrl}/api/tags`);
        if (!response.ok) return [];
        const data = (await response.json()) as { models: { name: string }[] };
        return data.models.map((m) => m.name);
    }

    async isAvailable(): Promise<boolean> {
        try {
            const response = await fetch(`${this.baseUrl}/api/tags`);
            return response.ok;
        } catch {
            return false;
        }
    }
}

import type { ChartBlockData } from '@deckforge/cdm';

/**
 * Server-side chart renderer using Chart.js + chartjs-node-canvas.
 * Produces PNG buffers for embedding in PPTX/PDF exports.
 */
export class ChartRenderer {
    private canvasRenderService: any;
    private initialized = false;

    async init(): Promise<void> {
        if (this.initialized) return;
        const { ChartJSNodeCanvas } = await import('chartjs-node-canvas');
        this.canvasRenderService = new ChartJSNodeCanvas({
            width: 800,
            height: 500,
            backgroundColour: 'transparent',
        });
        this.initialized = true;
    }

    async renderToBuffer(data: ChartBlockData): Promise<Buffer> {
        await this.init();

        const COLORS = [
            '#3B82F6', '#8B5CF6', '#EC4899', '#F59E0B',
            '#10B981', '#EF4444', '#06B6D4', '#84CC16',
        ];

        const config = {
            type: this.mapChartType(data.chartType),
            data: {
                labels: data.labels,
                datasets: data.datasets.map((ds, i) => ({
                    label: ds.label,
                    data: ds.data,
                    backgroundColor: ds.color || COLORS[i % COLORS.length],
                    borderColor: ds.color || COLORS[i % COLORS.length],
                    borderWidth: data.chartType === 'line' ? 2 : 1,
                    fill: data.chartType === 'area',
                })),
            },
            options: {
                responsive: false,
                plugins: {
                    title: data.title
                        ? { display: true, text: data.title, font: { size: 16 } }
                        : { display: false },
                    legend: { position: 'bottom' as const },
                },
            },
        };

        return this.canvasRenderService.renderToBuffer(config);
    }

    private mapChartType(type: string): string {
        if (type === 'area') return 'line';
        return type;
    }
}

import PptxGenJS from 'pptxgenjs';
import type { CDMDocument, Block, Slide, ChartBlockData } from '@deckforge/cdm';
import { getLayoutSlots } from '@deckforge/layout';
import { ChartRenderer } from '../charts/ChartRenderer';

/**
 * Exports a CDM document to PPTX format using pptxgenjs.
 * Converts percentage-based layout positions to inches (10x7.5 slide).
 */
export class PptxExporter {
    private chartRenderer = new ChartRenderer();

    async export(doc: CDMDocument): Promise<Buffer> {
        const pptx = new PptxGenJS();
        pptx.defineLayout({ name: 'WIDE', width: 13.33, height: 7.5 });
        pptx.layout = 'WIDE';
        pptx.title = doc.title;
        pptx.author = doc.author || 'DeckForge';

        for (const section of doc.sections) {
            for (const slide of section.slides) {
                await this.addSlide(pptx, slide, doc);
            }
        }

        const data = await pptx.write({ outputType: 'nodebuffer' });
        return data as Buffer;
    }

    private async addSlide(
        pptx: PptxGenJS,
        slide: Slide,
        doc: CDMDocument,
    ): Promise<void> {
        const pptxSlide = pptx.addSlide();
        const { theme } = doc;

        // Set background
        if (slide.background?.color) {
            pptxSlide.background = { fill: slide.background.color.replace('#', '') };
        } else {
            pptxSlide.background = { fill: theme.colors.background.replace('#', '') };
        }

        // Speaker notes
        if (slide.speakerNotes) {
            pptxSlide.addNotes(slide.speakerNotes);
        }

        const slots = getLayoutSlots(slide.layout);
        const slotNames = Object.keys(slots);

        const sorted = [...slide.blocks].sort((a, b) => a.sortOrder - b.sortOrder);

        for (let i = 0; i < sorted.length && i < slotNames.length; i++) {
            const block = sorted[i];
            const slot = slots[slotNames[i]];

            // Convert percentages to inches (13.33 x 7.5 slide)
            const x = (slot.x / 100) * 13.33;
            const y = (slot.y / 100) * 7.5;
            const w = (slot.w / 100) * 13.33;
            const h = (slot.h / 100) * 7.5;

            await this.addBlock(pptxSlide, block, { x, y, w, h }, theme);
        }
    }

    private async addBlock(
        slide: any,
        block: Block,
        pos: { x: number; y: number; w: number; h: number },
        theme: CDMDocument['theme'],
    ): Promise<void> {
        const data = block.data as any;

        switch (block.type) {
            case 'text':
                slide.addText(data.content, {
                    x: pos.x,
                    y: pos.y,
                    w: pos.w,
                    h: pos.h,
                    fontSize: data.fontSize || 24,
                    fontFace: theme.fonts.heading,
                    color: (data.color || theme.colors.text).replace('#', ''),
                    bold: data.fontWeight === 'bold',
                    align: data.align || 'left',
                    valign: 'middle',
                    wrap: true,
                });
                break;

            case 'bullets':
                const bulletItems = (data.items || []).map((item: string) => ({
                    text: item,
                    options: {
                        fontSize: 18,
                        color: theme.colors.text.replace('#', ''),
                        bullet: { indent: 20 },
                    },
                }));
                slide.addText(bulletItems, {
                    x: pos.x,
                    y: pos.y,
                    w: pos.w,
                    h: pos.h,
                    fontFace: theme.fonts.body,
                    valign: 'top',
                });
                break;

            case 'table':
                const tableRows = [
                    (data.headers || []).map((h: string) => ({
                        text: h,
                        options: {
                            bold: true,
                            fill: { color: theme.colors.primary.replace('#', '') },
                            color: 'FFFFFF',
                            fontSize: 14,
                        },
                    })),
                    ...(data.rows || []).map((row: string[], idx: number) =>
                        row.map((cell: string) => ({
                            text: cell,
                            options: {
                                fill: {
                                    color: idx % 2 === 0
                                        ? theme.colors.surface.replace('#', '')
                                        : theme.colors.background.replace('#', ''),
                                },
                                color: theme.colors.text.replace('#', ''),
                                fontSize: 12,
                            },
                        })),
                    ),
                ];
                slide.addTable(tableRows, {
                    x: pos.x,
                    y: pos.y,
                    w: pos.w,
                    h: pos.h,
                    border: { type: 'solid', pt: 0.5, color: '364152' },
                });
                break;

            case 'chart':
                try {
                    const chartBuffer = await this.chartRenderer.renderToBuffer(data as ChartBlockData);
                    const base64 = chartBuffer.toString('base64');
                    slide.addImage({
                        data: `image/png;base64,${base64}`,
                        x: pos.x,
                        y: pos.y,
                        w: pos.w,
                        h: pos.h,
                    });
                } catch {
                    slide.addText('Chart rendering error', {
                        x: pos.x, y: pos.y, w: pos.w, h: pos.h,
                        color: 'FF0000', fontSize: 14,
                    });
                }
                break;

            case 'kpi':
                slide.addText([
                    { text: data.value || '', options: { fontSize: 40, bold: true, color: theme.colors.primary.replace('#', '') } },
                    { text: '\n', options: { fontSize: 8 } },
                    { text: data.label || '', options: { fontSize: 16, color: theme.colors.textSecondary.replace('#', '') } },
                    ...(data.delta ? [
                        { text: '\n', options: { fontSize: 4 } },
                        {
                            text: `${data.deltaDirection === 'up' ? '▲' : data.deltaDirection === 'down' ? '▼' : '●'} ${data.delta}`,
                            options: {
                                fontSize: 14,
                                color: data.deltaDirection === 'up' ? '10B981' : data.deltaDirection === 'down' ? 'EF4444' : '94A3B8',
                            },
                        },
                    ] : []),
                ], {
                    x: pos.x, y: pos.y, w: pos.w, h: pos.h,
                    align: 'center', valign: 'middle',
                });
                break;

            case 'image':
                if (data.src) {
                    slide.addImage({
                        path: data.src,
                        x: pos.x,
                        y: pos.y,
                        w: pos.w,
                        h: pos.h,
                        sizing: { type: data.fit === 'contain' ? 'contain' : 'cover', w: pos.w, h: pos.h },
                    });
                }
                break;

            case 'callout':
                const variantColors: Record<string, string> = {
                    info: '3B82F6', warning: 'F59E0B', success: '10B981',
                    error: 'EF4444', quote: '8B5CF6',
                };
                slide.addShape('rect', {
                    x: pos.x, y: pos.y, w: pos.w, h: pos.h,
                    fill: { color: (variantColors[data.variant] || '3B82F6'), transparency: 85 },
                    rectRadius: 0.1,
                });
                slide.addText(data.content, {
                    x: pos.x + 0.2, y: pos.y + 0.2, w: pos.w - 0.4, h: pos.h - 0.4,
                    fontSize: 16, color: theme.colors.text.replace('#', ''),
                    fontFace: theme.fonts.body, valign: 'middle', wrap: true,
                });
                break;

            case 'divider':
                slide.addShape('line', {
                    x: pos.x, y: pos.y + pos.h / 2, w: pos.w, h: 0,
                    line: {
                        color: (data.color || theme.colors.textSecondary).replace('#', ''),
                        width: 1,
                        dashType: data.style === 'dashed' ? 'dash' : data.style === 'dotted' ? 'dot' : 'solid',
                    },
                });
                break;

            case 'code':
                slide.addText(data.code || '', {
                    x: pos.x, y: pos.y, w: pos.w, h: pos.h,
                    fontFace: theme.fonts.mono,
                    fontSize: 12,
                    color: theme.colors.text.replace('#', ''),
                    fill: { color: '0F172A' },
                    valign: 'top',
                    wrap: true,
                    paraSpaceAfter: 4,
                });
                break;
        }
    }
}

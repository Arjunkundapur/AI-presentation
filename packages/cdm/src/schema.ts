import { z } from 'zod';

// ─── Enums ───

export const BlockTypeSchema = z.enum([
    'text', 'bullets', 'table', 'chart', 'kpi',
    'image', 'callout', 'divider', 'code',
]);

export const LayoutNameSchema = z.enum([
    'title-only', 'title-body', 'title-bullets', 'two-column',
    'three-column', 'full-image', 'kpi-row', 'comparison',
    'chart-text', 'blank',
]);

export const TransitionSchema = z.enum(['none', 'fade', 'slide', 'zoom']);

export const ChartTypeSchema = z.enum([
    'bar', 'line', 'pie', 'doughnut', 'scatter', 'area', 'radar',
]);

// ─── Block Data Schemas ───

export const TextBlockDataSchema = z.object({
    content: z.string(),
    fontSize: z.number().min(8).max(120).optional(),
    fontWeight: z.enum(['normal', 'bold']).optional(),
    color: z.string().optional(),
    align: z.enum(['left', 'center', 'right']).optional(),
});

export const BulletsBlockDataSchema = z.object({
    items: z.array(z.string()).min(1).max(20),
    ordered: z.boolean().optional(),
    iconStyle: z.enum(['disc', 'check', 'arrow', 'number']).optional(),
});

export const TableBlockDataSchema = z.object({
    headers: z.array(z.string()).min(1).max(20),
    rows: z.array(z.array(z.string())).max(100),
    striped: z.boolean().optional(),
    highlightFirst: z.boolean().optional(),
});

export const ChartBlockDataSchema = z.object({
    chartType: ChartTypeSchema,
    title: z.string().optional(),
    labels: z.array(z.string()),
    datasets: z.array(z.object({
        label: z.string(),
        data: z.array(z.number()),
        color: z.string().optional(),
    })).min(1),
});

export const KpiBlockDataSchema = z.object({
    label: z.string(),
    value: z.string(),
    delta: z.string().optional(),
    deltaDirection: z.enum(['up', 'down', 'neutral']).optional(),
    icon: z.string().optional(),
});

export const ImageBlockDataSchema = z.object({
    src: z.string().url(),
    alt: z.string().optional(),
    fit: z.enum(['cover', 'contain', 'fill']).optional(),
    caption: z.string().optional(),
});

export const CalloutBlockDataSchema = z.object({
    variant: z.enum(['info', 'warning', 'success', 'error', 'quote']),
    title: z.string().optional(),
    content: z.string(),
    icon: z.string().optional(),
});

export const DividerBlockDataSchema = z.object({
    style: z.enum(['solid', 'dashed', 'dotted', 'gradient']).optional(),
    color: z.string().optional(),
});

export const CodeBlockDataSchema = z.object({
    language: z.string(),
    code: z.string(),
    showLineNumbers: z.boolean().optional(),
});

// ─── Discriminated Block Data ───

export const BlockDataSchema = z.union([
    TextBlockDataSchema,
    BulletsBlockDataSchema,
    TableBlockDataSchema,
    ChartBlockDataSchema,
    KpiBlockDataSchema,
    ImageBlockDataSchema,
    CalloutBlockDataSchema,
    DividerBlockDataSchema,
    CodeBlockDataSchema,
]);

// ─── Block ───

export const BlockSchema = z.object({
    id: z.string().uuid(),
    type: BlockTypeSchema,
    data: z.record(z.unknown()), // Loose validation; per-type validated in commands
    sortOrder: z.number().int().min(0),
});

// ─── Slide ───

export const SlideSchema = z.object({
    id: z.string().uuid(),
    layout: LayoutNameSchema,
    blocks: z.array(BlockSchema).max(10),
    sortOrder: z.number().int().min(0),
    transition: TransitionSchema.optional(),
    speakerNotes: z.string().max(2000).optional(),
    background: z.object({
        color: z.string().optional(),
        image: z.string().optional(),
        gradient: z.string().optional(),
    }).optional(),
});

// ─── Section ───

export const SectionSchema = z.object({
    id: z.string().uuid(),
    title: z.string().max(200),
    slides: z.array(SlideSchema).min(1).max(100),
    sortOrder: z.number().int().min(0),
});

// ─── Theme ───

export const ThemeColorsSchema = z.object({
    primary: z.string(),
    secondary: z.string(),
    accent: z.string(),
    background: z.string(),
    surface: z.string(),
    text: z.string(),
    textSecondary: z.string(),
});

export const ThemeFontsSchema = z.object({
    heading: z.string(),
    body: z.string(),
    mono: z.string(),
});

export const ThemeSchema = z.object({
    name: z.string(),
    colors: ThemeColorsSchema,
    fonts: ThemeFontsSchema,
});

// ─── CDM Document ───

export const CDMDocumentSchema = z.object({
    cdmVersion: z.literal('1.0.0'),
    title: z.string().min(1).max(500),
    subtitle: z.string().max(500).optional(),
    author: z.string().optional(),
    theme: ThemeSchema,
    sections: z.array(SectionSchema).min(1).max(50),
    metadata: z.record(z.unknown()).optional(),
});

// ─── Default Theme ───

export const DEFAULT_THEME = {
    name: 'DeckForge Default',
    colors: {
        primary: '#2563EB',
        secondary: '#7C3AED',
        accent: '#F59E0B',
        background: '#0F172A',
        surface: '#1E293B',
        text: '#F8FAFC',
        textSecondary: '#94A3B8',
    },
    fonts: {
        heading: 'Inter',
        body: 'Inter',
        mono: 'JetBrains Mono',
    },
} as const;

// ─── Empty Document Factory ───

export function createEmptyDocument(title: string): z.infer<typeof CDMDocumentSchema> {
    return {
        cdmVersion: '1.0.0',
        title,
        theme: { ...DEFAULT_THEME },
        sections: [
            {
                id: crypto.randomUUID(),
                title: 'Main',
                sortOrder: 0,
                slides: [
                    {
                        id: crypto.randomUUID(),
                        layout: 'title-only',
                        sortOrder: 0,
                        blocks: [
                            {
                                id: crypto.randomUUID(),
                                type: 'text',
                                sortOrder: 0,
                                data: { content: title },
                            },
                        ],
                    },
                ],
            },
        ],
    };
}

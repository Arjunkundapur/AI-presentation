// ─── CDM Types ───
// Canonical Document Model — the single source of truth for presentation structure.

export type BlockType =
    | 'text'
    | 'bullets'
    | 'table'
    | 'chart'
    | 'kpi'
    | 'image'
    | 'callout'
    | 'divider'
    | 'code';

export type LayoutName =
    | 'title-only'
    | 'title-body'
    | 'title-bullets'
    | 'two-column'
    | 'three-column'
    | 'full-image'
    | 'kpi-row'
    | 'comparison'
    | 'chart-text'
    | 'blank';

export type TransitionType = 'none' | 'fade' | 'slide' | 'zoom';

export type ChartType = 'bar' | 'line' | 'pie' | 'doughnut' | 'scatter' | 'area' | 'radar';

// ─── Block Data Types ───

export interface TextBlockData {
    content: string;
    fontSize?: number;
    fontWeight?: 'normal' | 'bold';
    color?: string;
    align?: 'left' | 'center' | 'right';
}

export interface BulletsBlockData {
    items: string[];
    ordered?: boolean;
    iconStyle?: 'disc' | 'check' | 'arrow' | 'number';
}

export interface TableBlockData {
    headers: string[];
    rows: string[][];
    striped?: boolean;
    highlightFirst?: boolean;
}

export interface ChartBlockData {
    chartType: ChartType;
    title?: string;
    labels: string[];
    datasets: {
        label: string;
        data: number[];
        color?: string;
    }[];
}

export interface KpiBlockData {
    label: string;
    value: string;
    delta?: string;
    deltaDirection?: 'up' | 'down' | 'neutral';
    icon?: string;
}

export interface ImageBlockData {
    src: string;
    alt?: string;
    fit?: 'cover' | 'contain' | 'fill';
    caption?: string;
}

export interface CalloutBlockData {
    variant: 'info' | 'warning' | 'success' | 'error' | 'quote';
    title?: string;
    content: string;
    icon?: string;
}

export interface DividerBlockData {
    style?: 'solid' | 'dashed' | 'dotted' | 'gradient';
    color?: string;
}

export interface CodeBlockData {
    language: string;
    code: string;
    showLineNumbers?: boolean;
}

// ─── Block Data Union ───

export type BlockData =
    | TextBlockData
    | BulletsBlockData
    | TableBlockData
    | ChartBlockData
    | KpiBlockData
    | ImageBlockData
    | CalloutBlockData
    | DividerBlockData
    | CodeBlockData;

// ─── Block ───

export interface Block {
    id: string;
    type: BlockType;
    data: BlockData;
    sortOrder: number;
}

// ─── Slide ───

export interface Slide {
    id: string;
    layout: LayoutName;
    blocks: Block[];
    sortOrder: number;
    transition?: TransitionType;
    speakerNotes?: string;
    background?: {
        color?: string;
        image?: string;
        gradient?: string;
    };
}

// ─── Section ───

export interface Section {
    id: string;
    title: string;
    slides: Slide[];
    sortOrder: number;
}

// ─── Theme ───

export interface ThemeColors {
    primary: string;
    secondary: string;
    accent: string;
    background: string;
    surface: string;
    text: string;
    textSecondary: string;
}

export interface ThemeFonts {
    heading: string;
    body: string;
    mono: string;
}

export interface Theme {
    name: string;
    colors: ThemeColors;
    fonts: ThemeFonts;
}

// ─── CDM Document ───

export interface CDMDocument {
    cdmVersion: '1.0.0';
    title: string;
    subtitle?: string;
    author?: string;
    theme: Theme;
    sections: Section[];
    metadata?: Record<string, unknown>;
}

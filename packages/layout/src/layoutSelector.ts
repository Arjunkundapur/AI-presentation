import type { Block, LayoutName, Slide } from '@deckforge/cdm';

// ─── Slot Definitions ───
// Each layout defines named slots with position/size as percentages of slide area.

export interface SlotPosition {
    x: number; // % from left
    y: number; // % from top
    w: number; // % width
    h: number; // % height
}

const LAYOUTS: Record<LayoutName, { slots: Record<string, SlotPosition> }> = {
    'title-only': {
        slots: {
            title: { x: 10, y: 35, w: 80, h: 30 },
        },
    },
    'title-body': {
        slots: {
            title: { x: 8, y: 5, w: 84, h: 15 },
            body: { x: 8, y: 25, w: 84, h: 65 },
        },
    },
    'title-bullets': {
        slots: {
            title: { x: 8, y: 5, w: 84, h: 15 },
            bullets: { x: 8, y: 25, w: 84, h: 65 },
        },
    },
    'two-column': {
        slots: {
            title: { x: 8, y: 5, w: 84, h: 12 },
            left: { x: 8, y: 22, w: 40, h: 68 },
            right: { x: 52, y: 22, w: 40, h: 68 },
        },
    },
    'three-column': {
        slots: {
            title: { x: 5, y: 5, w: 90, h: 12 },
            col1: { x: 5, y: 22, w: 28, h: 68 },
            col2: { x: 36, y: 22, w: 28, h: 68 },
            col3: { x: 67, y: 22, w: 28, h: 68 },
        },
    },
    'full-image': {
        slots: {
            image: { x: 0, y: 0, w: 100, h: 100 },
        },
    },
    'kpi-row': {
        slots: {
            title: { x: 8, y: 5, w: 84, h: 15 },
            kpi1: { x: 5, y: 28, w: 20, h: 60 },
            kpi2: { x: 28, y: 28, w: 20, h: 60 },
            kpi3: { x: 51, y: 28, w: 20, h: 60 },
            kpi4: { x: 74, y: 28, w: 20, h: 60 },
        },
    },
    comparison: {
        slots: {
            title: { x: 8, y: 5, w: 84, h: 12 },
            left: { x: 5, y: 22, w: 43, h: 70 },
            right: { x: 52, y: 22, w: 43, h: 70 },
        },
    },
    'chart-text': {
        slots: {
            title: { x: 8, y: 5, w: 84, h: 12 },
            chart: { x: 5, y: 22, w: 55, h: 70 },
            text: { x: 63, y: 22, w: 32, h: 70 },
        },
    },
    blank: {
        slots: {
            content: { x: 5, y: 5, w: 90, h: 90 },
        },
    },
};

// ─── Layout Selector ───

interface LayoutScore {
    layout: LayoutName;
    score: number;
}

/**
 * Select the best layout for a set of blocks based on their types and count.
 * Pure heuristic — no AI needed.
 */
export function selectLayout(blocks: Block[]): LayoutName {
    if (blocks.length === 0) return 'blank';

    const types = blocks.map((b) => b.type);
    const hasChart = types.includes('chart');
    const hasKpi = types.includes('kpi');
    const hasImage = types.includes('image');
    const hasTable = types.includes('table');
    const hasBullets = types.includes('bullets');
    const hasText = types.includes('text');
    const kpiCount = types.filter((t) => t === 'kpi').length;

    const scores: LayoutScore[] = [];

    // Score each layout
    if (blocks.length === 1 && hasText) {
        scores.push({ layout: 'title-only', score: 90 });
    }

    if (blocks.length === 1 && hasImage) {
        scores.push({ layout: 'full-image', score: 95 });
    }

    if (kpiCount >= 3) {
        scores.push({ layout: 'kpi-row', score: 85 + kpiCount * 2 });
    }

    if (hasChart && hasText) {
        scores.push({ layout: 'chart-text', score: 88 });
    }

    if (hasBullets && !hasChart) {
        scores.push({ layout: 'title-bullets', score: 80 });
    }

    if (blocks.length === 2 && !hasChart) {
        scores.push({ layout: 'two-column', score: 75 });
    }

    if (blocks.length >= 3 && !hasChart && !hasKpi) {
        scores.push({ layout: 'three-column', score: 70 });
    }

    if (hasTable || (hasText && blocks.length <= 3)) {
        scores.push({ layout: 'title-body', score: 65 });
    }

    // Fallback
    scores.push({ layout: 'title-body', score: 50 });

    // Return highest score
    scores.sort((a, b) => b.score - a.score);
    return scores[0].layout;
}

/**
 * Get slot positions for a given layout.
 */
export function getLayoutSlots(layout: LayoutName): Record<string, SlotPosition> {
    return LAYOUTS[layout]?.slots ?? LAYOUTS['blank'].slots;
}

/**
 * Assign blocks to layout slots.
 * Returns a map of slotName → block.
 */
export function assignBlocksToSlots(
    blocks: Block[],
    layout: LayoutName,
): Record<string, Block> {
    const slots = getLayoutSlots(layout);
    const slotNames = Object.keys(slots);
    const result: Record<string, Block> = {};

    const sorted = [...blocks].sort((a, b) => a.sortOrder - b.sortOrder);

    for (let i = 0; i < sorted.length && i < slotNames.length; i++) {
        result[slotNames[i]] = sorted[i];
    }

    return result;
}

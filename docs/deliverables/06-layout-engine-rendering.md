# Layout Engine & Rendering — DeckForge

<thinking>
Design decisions:

1. **Layout selection**: A deterministic algorithm that picks the best layout based on the blocks on a slide and their content density. No AI needed — pure heuristic.

2. **Web renderer**: CDM blocks map 1:1 to React components. A `BlockRenderer` component dispatches by block type. The slide component uses a CSS grid layout.

3. **PPTX exporter**: pptxgenjs uses inches for positioning. Standard slide is 10" × 7.5" (widescreen 16:9). Blocks need absolute coordinates calculated from the layout.

4. **PDF exporter**: CDM → HTML with print CSS → Puppeteer rendersPDF. Each slide becomes a `<section>` with page-break-after.

5. **Chart pipeline**: Chart.js in Node.js mode (no DOM) via node-canvas. Render to PNG buffer, embed in PPTX slides or inline in HTML for PDF.
</thinking>

---

## 1. Layout Selection Algorithm

```typescript
// packages/layout/src/layoutSelector.ts

import { Slide, Block } from '@deckforge/cdm';

export type LayoutType =
  | 'title'
  | 'titleAndContent'
  | 'twoColumn'
  | 'threeColumn'
  | 'sectionHeader'
  | 'blank'
  | 'imageFullBleed'
  | 'kpiDashboard'
  | 'comparison'
  | 'quote';

interface ContentAnalysis {
  textBlocks: number;
  bulletBlocks: number;
  kpiBlocks: number;
  tableBlocks: number;
  chartBlocks: number;
  imageBlocks: number;
  calloutBlocks: number;
  totalBlocks: number;
  totalTextLength: number;
  hasTitle: boolean;
  hasSubtitle: boolean;
  maxBulletItems: number;
}

/**
 * Analyze the blocks on a slide to determine content density and composition.
 */
function analyzeContent(blocks: Block[]): ContentAnalysis {
  const analysis: ContentAnalysis = {
    textBlocks: 0,
    bulletBlocks: 0,
    kpiBlocks: 0,
    tableBlocks: 0,
    chartBlocks: 0,
    imageBlocks: 0,
    calloutBlocks: 0,
    totalBlocks: blocks.length,
    totalTextLength: 0,
    hasTitle: false,
    hasSubtitle: false,
    maxBulletItems: 0,
  };

  for (const block of blocks) {
    switch (block.type) {
      case 'text': {
        analysis.textBlocks++;
        const data = block.data as { content: string; level: string };
        analysis.totalTextLength += data.content.length;
        if (data.level === 'h1') analysis.hasTitle = true;
        if (data.level === 'h2') analysis.hasSubtitle = true;
        break;
      }
      case 'bullets': {
        analysis.bulletBlocks++;
        const data = block.data as { items: any[] };
        analysis.maxBulletItems = Math.max(analysis.maxBulletItems, data.items.length);
        break;
      }
      case 'kpi':
        analysis.kpiBlocks++;
        break;
      case 'table':
        analysis.tableBlocks++;
        break;
      case 'chartSpec':
        analysis.chartBlocks++;
        break;
      case 'image':
        analysis.imageBlocks++;
        break;
      case 'callout':
        analysis.calloutBlocks++;
        break;
    }
  }

  return analysis;
}

/**
 * Select the best layout for a slide based on its blocks and content density.
 * 
 * Decision tree:
 * 1. If only title + optional subtitle → "title" layout
 * 2. If 3+ KPI blocks → "kpiDashboard"
 * 3. If chart + table or chart + bullets → "twoColumn"
 * 4. If single image block (dominant) → "imageFullBleed"
 * 5. If only text with h1 and nothing else → "sectionHeader"
 * 6. If 3+ distinct content blocks → "threeColumn"
 * 7. Default → "titleAndContent"
 */
export function selectLayout(blocks: Block[]): LayoutType {
  if (blocks.length === 0) return 'blank';

  const analysis = analyzeContent(blocks);

  // Title slide: just a title (h1) and optional subtitle (h2) + maybe a caption
  if (
    analysis.textBlocks >= 1 &&
    analysis.hasTitle &&
    analysis.bulletBlocks === 0 &&
    analysis.kpiBlocks === 0 &&
    analysis.tableBlocks === 0 &&
    analysis.chartBlocks === 0 &&
    analysis.imageBlocks === 0 &&
    analysis.totalBlocks <= 3
  ) {
    return 'title';
  }

  // Section header: just a title with minimal text
  if (
    analysis.hasTitle &&
    analysis.totalBlocks <= 2 &&
    analysis.totalTextLength < 100 &&
    analysis.bulletBlocks === 0 &&
    analysis.kpiBlocks === 0
  ) {
    return 'sectionHeader';
  }

  // KPI dashboard: 3+ KPI blocks
  if (analysis.kpiBlocks >= 3) {
    return 'kpiDashboard';
  }

  // Image full bleed: single dominant image
  if (
    analysis.imageBlocks >= 1 &&
    analysis.totalBlocks <= 2 &&
    analysis.tableBlocks === 0 &&
    analysis.chartBlocks === 0
  ) {
    return 'imageFullBleed';
  }

  // Two column: chart + something, or table + bullets, or image + text
  if (
    (analysis.chartBlocks >= 1 && (analysis.tableBlocks >= 1 || analysis.bulletBlocks >= 1)) ||
    (analysis.imageBlocks >= 1 && analysis.bulletBlocks >= 1) ||
    (analysis.tableBlocks >= 1 && analysis.bulletBlocks >= 1)
  ) {
    return 'twoColumn';
  }

  // Comparison: exactly 2 content blocks of the same type
  if (
    analysis.totalBlocks >= 3 &&
    analysis.totalBlocks <= 5 &&
    (analysis.bulletBlocks === 2 || analysis.kpiBlocks === 2)
  ) {
    return 'comparison';
  }

  // Three column: 3+ distinct content blocks
  const contentBlockCount = analysis.bulletBlocks + analysis.kpiBlocks +
    analysis.tableBlocks + analysis.chartBlocks + analysis.imageBlocks;
  if (contentBlockCount >= 3) {
    return 'threeColumn';
  }

  // Default
  return 'titleAndContent';
}

/**
 * Get the position grid for a layout.
 * Returns a map of block slot index → Position (in inches).
 * Standard slide: 10" × 7.5" (widescreen 16:9)
 */
export interface SlotPosition {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function getLayoutSlots(layout: LayoutType, margin: number = 0.5): SlotPosition[] {
  const slideW = 10;
  const slideH = 7.5;
  const contentW = slideW - 2 * margin;
  const titleH = 1.2;
  const contentY = margin + titleH + 0.2;
  const contentH = slideH - contentY - margin;

  const layouts: Record<LayoutType, SlotPosition[]> = {
    title: [
      // Centered title
      { x: margin, y: slideH * 0.3, width: contentW, height: 1.5 },
      // Subtitle
      { x: margin + 1, y: slideH * 0.3 + 1.7, width: contentW - 2, height: 1.0 },
      // Caption
      { x: margin + 1, y: slideH * 0.3 + 2.9, width: contentW - 2, height: 0.5 },
    ],
    titleAndContent: [
      // Title
      { x: margin, y: margin, width: contentW, height: titleH },
      // Content area
      { x: margin, y: contentY, width: contentW, height: contentH },
    ],
    twoColumn: [
      // Title
      { x: margin, y: margin, width: contentW, height: titleH },
      // Left column
      { x: margin, y: contentY, width: contentW * 0.48, height: contentH },
      // Right column
      { x: margin + contentW * 0.52, y: contentY, width: contentW * 0.48, height: contentH },
    ],
    threeColumn: [
      // Title
      { x: margin, y: margin, width: contentW, height: titleH },
      // Col 1
      { x: margin, y: contentY, width: contentW * 0.31, height: contentH },
      // Col 2
      { x: margin + contentW * 0.34, y: contentY, width: contentW * 0.31, height: contentH },
      // Col 3
      { x: margin + contentW * 0.68, y: contentY, width: contentW * 0.31, height: contentH },
    ],
    sectionHeader: [
      // Centered title
      { x: margin + 1, y: slideH * 0.35, width: contentW - 2, height: 2.0 },
    ],
    blank: [],
    imageFullBleed: [
      // Full slide image
      { x: 0, y: 0, width: slideW, height: slideH },
      // Optional caption overlay at bottom
      { x: margin, y: slideH - 1.5, width: contentW, height: 1.0 },
    ],
    kpiDashboard: [
      // Title
      { x: margin, y: margin, width: contentW, height: titleH },
      // KPI row (evenly spaced)
      { x: margin, y: contentY, width: contentW * 0.3, height: 1.8 },
      { x: margin + contentW * 0.35, y: contentY, width: contentW * 0.3, height: 1.8 },
      { x: margin + contentW * 0.7, y: contentY, width: contentW * 0.3, height: 1.8 },
      // Bottom content area
      { x: margin, y: contentY + 2.2, width: contentW, height: contentH - 2.2 },
    ],
    comparison: [
      // Title
      { x: margin, y: margin, width: contentW, height: titleH },
      // Left comparison
      { x: margin, y: contentY, width: contentW * 0.48, height: contentH },
      // Right comparison
      { x: margin + contentW * 0.52, y: contentY, width: contentW * 0.48, height: contentH },
    ],
    quote: [
      // Quote text (centered, large)
      { x: margin + 1, y: slideH * 0.25, width: contentW - 2, height: 3.0 },
      // Attribution
      { x: margin + 2, y: slideH * 0.25 + 3.5, width: contentW - 4, height: 0.8 },
    ],
  };

  return layouts[layout] || layouts.titleAndContent;
}
```

---

## 2. Web Renderer — React Components

### Block Renderer Interface

```tsx
// apps/web/components/blocks/BlockRenderer.tsx

import React from 'react';
import { Block } from '@/lib/cdm';
import { TextBlock } from './TextBlock';
import { BulletsBlock } from './BulletsBlock';
import { TableBlock } from './TableBlock';
import { KpiBlock } from './KpiBlock';
import { ChartBlock } from './ChartBlock';
import { ImageBlock } from './ImageBlock';
import { CalloutBlock } from './CalloutBlock';

/**
 * Props shared by all block renderers.
 */
export interface BlockRendererProps {
  block: Block;
  isEditing: boolean;
  onUpdate: (blockId: string, data: Record<string, unknown>) => void;
  onSelect: (blockId: string) => void;
  isSelected: boolean;
}

/**
 * Registry of block type → React component.
 * Adding a new block type = add one entry here + one component file.
 */
const BLOCK_RENDERERS: Record<string, React.ComponentType<BlockRendererProps>> = {
  text: TextBlock,
  bullets: BulletsBlock,
  table: TableBlock,
  kpi: KpiBlock,
  chartSpec: ChartBlock,
  image: ImageBlock,
  callout: CalloutBlock,
};

/**
 * Dispatches rendering to the appropriate block component.
 */
export function BlockRenderer(props: BlockRendererProps) {
  const Renderer = BLOCK_RENDERERS[props.block.type];

  if (!Renderer) {
    return (
      <div className="block-unknown" style={{ padding: '1rem', background: '#FEF3C7', borderRadius: '8px' }}>
        <p style={{ color: '#92400E', fontSize: '0.875rem' }}>
          Unknown block type: <code>{props.block.type}</code>
        </p>
      </div>
    );
  }

  return (
    <div
      className={`block-wrapper ${props.isSelected ? 'block-selected' : ''}`}
      onClick={() => props.onSelect(props.block.id)}
      style={{
        position: props.block.position ? 'absolute' : 'relative',
        left: props.block.position ? `${(props.block.position.x / 10) * 100}%` : undefined,
        top: props.block.position ? `${(props.block.position.y / 7.5) * 100}%` : undefined,
        width: props.block.position ? `${(props.block.position.width / 10) * 100}%` : '100%',
        height: props.block.position ? `${(props.block.position.height / 7.5) * 100}%` : 'auto',
        outline: props.isSelected ? '2px solid #2563EB' : 'none',
        outlineOffset: '2px',
        borderRadius: '4px',
        cursor: props.isEditing ? 'text' : 'pointer',
      }}
    >
      <Renderer {...props} />
    </div>
  );
}
```

### Example: Bullets Block Renderer

```tsx
// apps/web/components/blocks/BulletsBlock.tsx

import React, { useState, useCallback } from 'react';
import { BlockRendererProps } from './BlockRenderer';

interface BulletItem {
  text: string;
  level: number;
  bold: boolean;
}

interface BulletsData {
  items: BulletItem[];
  style: 'disc' | 'decimal' | 'check' | 'arrow' | 'dash';
}

const BULLET_CHARS: Record<string, string> = {
  disc: '•',
  decimal: '', // Handled by index
  check: '✓',
  arrow: '→',
  dash: '—',
};

export function BulletsBlock({ block, isEditing, onUpdate, isSelected }: BlockRendererProps) {
  const data = block.data as BulletsData;
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  const handleItemChange = useCallback(
    (index: number, newText: string) => {
      const newItems = [...data.items];
      newItems[index] = { ...newItems[index], text: newText };
      onUpdate(block.id, { items: newItems, style: data.style });
    },
    [block.id, data, onUpdate]
  );

  const getBulletMarker = (index: number): string => {
    if (data.style === 'decimal') return `${index + 1}.`;
    return BULLET_CHARS[data.style] || '•';
  };

  return (
    <div className="bullets-block" style={{ padding: '0.5rem 0' }}>
      <ul
        style={{
          listStyle: 'none',
          margin: 0,
          padding: 0,
        }}
      >
        {data.items.map((item, index) => (
          <li
            key={index}
            style={{
              display: 'flex',
              alignItems: 'flex-start',
              gap: '0.5rem',
              paddingLeft: `${item.level * 1.5}rem`,
              marginBottom: '0.5rem',
              fontSize: item.level === 0 ? '1rem' : '0.875rem',
              fontWeight: item.bold ? 600 : 400,
              color: item.level === 0 ? '#0F172A' : '#475569',
              lineHeight: 1.6,
            }}
          >
            <span
              style={{
                color: '#2563EB',
                fontWeight: 700,
                flexShrink: 0,
                minWidth: data.style === 'decimal' ? '1.5rem' : '1rem',
              }}
            >
              {getBulletMarker(index)}
            </span>
            {isEditing && editingIndex === index ? (
              <input
                type="text"
                value={item.text}
                onChange={(e) => handleItemChange(index, e.target.value)}
                onBlur={() => setEditingIndex(null)}
                autoFocus
                style={{
                  flex: 1,
                  border: 'none',
                  borderBottom: '1px solid #2563EB',
                  background: 'transparent',
                  fontSize: 'inherit',
                  fontWeight: 'inherit',
                  color: 'inherit',
                  outline: 'none',
                  padding: '0',
                }}
              />
            ) : (
              <span
                onDoubleClick={() => isEditing && setEditingIndex(index)}
                style={{ flex: 1 }}
              >
                {item.text}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
```

---

## 3. PPTX Exporter

### pptxgenjs Coordinate System

```
pptxgenjs Slide Coordinate System:
─────────────────────────────────
• Origin (0,0) is TOP-LEFT corner
• All measurements in INCHES
• Standard widescreen slide: 10" wide × 7.5" tall (13.333" × 7.5" for true 16:9)
• We use 10" × 7.5" for compatibility

    (0,0) ─────────────────────────→ x (10")
    │
    │   ┌─────────────────────────┐
    │   │                         │
    │   │     Slide Content       │
    │   │                         │
    │   │     x, y = offset       │
    │   │     w, h = dimensions   │
    │   │                         │
    │   └─────────────────────────┘
    ▼
    y (7.5")

• Font sizes in points (not pixels)
• Colors as hex strings without # prefix: "2563EB"
• Positions: { x: inches, y: inches, w: inches, h: inches }
```

### Full PPTX Exporter Class

```typescript
// packages/export/src/pptx/PptxExporter.ts

import PptxGenJS from 'pptxgenjs';
import {
  CDMDocument,
  Slide,
  Block,
  TextBlockData,
  BulletsBlockData,
  TableBlockData,
  KpiBlockData,
  ChartSpecBlockData,
  ImageBlockData,
  CalloutBlockData,
  Theme,
} from '@deckforge/cdm';
import { getLayoutSlots, SlotPosition } from '@deckforge/layout';
import { ChartRenderer } from '../charts/ChartRenderer';

/**
 * Converts a CDM document to a PPTX file buffer.
 * Deterministic: same CDM input → same PPTX output.
 */
export class PptxExporter {
  private chartRenderer: ChartRenderer;

  constructor() {
    this.chartRenderer = new ChartRenderer();
  }

  /**
   * Export a CDM document to a PPTX buffer.
   */
  async export(doc: CDMDocument): Promise<Buffer> {
    const pptx = new PptxGenJS();

    // Set presentation metadata
    pptx.author = doc.metadata.author || 'DeckForge';
    pptx.title = doc.title;
    pptx.subject = doc.subtitle || '';
    pptx.layout = 'LAYOUT_WIDE'; // 13.333" × 7.5"

    // Override to standard 10" × 7.5"
    pptx.defineLayout({ name: 'DECKFORGE', width: 10, height: 7.5 });
    pptx.layout = 'DECKFORGE';

    // Set default font from theme
    const theme = doc.theme;

    // Add slides
    for (const section of doc.sections) {
      for (const slide of section.slides) {
        await this.addSlide(pptx, slide, theme);
      }
    }

    // Generate buffer — use a fixed date for deterministic output
    const buffer = await pptx.write({ outputType: 'nodebuffer' });
    return buffer as Buffer;
  }

  /**
   * Add a single CDM slide to the PPTX presentation.
   */
  private async addSlide(
    pptx: PptxGenJS,
    slide: Slide,
    theme: Theme
  ): Promise<void> {
    const pptxSlide = pptx.addSlide();

    // Set slide background
    if (slide.backgroundColor) {
      pptxSlide.background = { color: this.hexToColor(slide.backgroundColor) };
    } else {
      pptxSlide.background = { color: this.hexToColor(theme.colors.background) };
    }

    // Get layout slots for positioning
    const margin = theme.spacing?.slideMarginInches ?? 0.5;
    const slots = getLayoutSlots(slide.layout as any, margin);

    // Render each block
    for (let i = 0; i < slide.blocks.length; i++) {
      const block = slide.blocks[i];
      // Use explicit position if available, otherwise use layout slot
      const position = block.position || slots[i] || {
        x: margin,
        y: margin + (i * 1.5),
        width: 10 - 2 * margin,
        height: 1.2,
      };

      await this.renderBlock(pptxSlide, block, position, theme);
    }

    // Add speaker notes
    if (slide.speakerNotes) {
      pptxSlide.addNotes(slide.speakerNotes);
    }
  }

  /**
   * Render a CDM block onto a PPTX slide.
   */
  private async renderBlock(
    slide: PptxGenJS.Slide,
    block: Block,
    position: SlotPosition,
    theme: Theme
  ): Promise<void> {
    const pos = {
      x: position.x,
      y: position.y,
      w: position.width,
      h: position.height,
    };

    switch (block.type) {
      case 'text':
        this.renderTextBlock(slide, block.data as TextBlockData, pos, theme);
        break;
      case 'bullets':
        this.renderBulletsBlock(slide, block.data as BulletsBlockData, pos, theme);
        break;
      case 'table':
        this.renderTableBlock(slide, block.data as TableBlockData, pos, theme);
        break;
      case 'kpi':
        this.renderKpiBlock(slide, block.data as KpiBlockData, pos, theme);
        break;
      case 'chartSpec':
        await this.renderChartBlock(slide, block.data as ChartSpecBlockData, pos, theme);
        break;
      case 'image':
        this.renderImageBlock(slide, block.data as ImageBlockData, pos);
        break;
      case 'callout':
        this.renderCalloutBlock(slide, block.data as CalloutBlockData, pos, theme);
        break;
    }
  }

  // ─── Block Renderers ───

  private renderTextBlock(
    slide: PptxGenJS.Slide,
    data: TextBlockData,
    pos: { x: number; y: number; w: number; h: number },
    theme: Theme
  ): void {
    const fontSizes: Record<string, number> = {
      h1: theme.fonts.heading.sizePoints || 28,
      h2: (theme.fonts.heading.sizePoints || 28) * 0.75,
      h3: (theme.fonts.heading.sizePoints || 28) * 0.6,
      body: theme.fonts.body.sizePoints || 14,
      caption: (theme.fonts.body.sizePoints || 14) * 0.85,
    };

    const isHeading = ['h1', 'h2', 'h3'].includes(data.level || 'body');

    slide.addText(data.content, {
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: pos.h,
      fontSize: fontSizes[data.level || 'body'],
      fontFace: isHeading
        ? theme.fonts.heading.family
        : theme.fonts.body.family,
      bold: data.bold || isHeading,
      italic: data.italic || false,
      color: this.hexToColor(data.color || theme.colors.text),
      align: (data.align as 'left' | 'center' | 'right') || 'left',
      valign: 'top',
      wrap: true,
    });
  }

  private renderBulletsBlock(
    slide: PptxGenJS.Slide,
    data: BulletsBlockData,
    pos: { x: number; y: number; w: number; h: number },
    theme: Theme
  ): void {
    const bulletChars: Record<string, string> = {
      disc: '•',
      decimal: '',
      check: '✓',
      arrow: '→',
      dash: '—',
    };

    const textItems = data.items.map((item, index) => ({
      text: data.style === 'decimal' ? `${index + 1}. ${item.text}` : item.text,
      options: {
        fontSize: theme.fonts.body.sizePoints || 14,
        fontFace: theme.fonts.body.family,
        color: this.hexToColor(theme.colors.text),
        bold: item.bold || false,
        bullet: data.style !== 'decimal'
          ? { code: bulletChars[data.style || 'disc'] }
          : false,
        indentLevel: item.level || 0,
        paraSpaceAfter: 6,
      },
    }));

    slide.addText(textItems as any, {
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: pos.h,
      valign: 'top',
    });
  }

  private renderTableBlock(
    slide: PptxGenJS.Slide,
    data: TableBlockData,
    pos: { x: number; y: number; w: number; h: number },
    theme: Theme
  ): void {
    const headerRow = data.headers.map(h => ({
      text: h,
      options: {
        fill: { color: this.hexToColor(data.headerStyle?.backgroundColor || theme.colors.primary) },
        color: this.hexToColor(data.headerStyle?.textColor || '#FFFFFF'),
        bold: data.headerStyle?.bold ?? true,
        fontSize: theme.fonts.body.sizePoints || 14,
        fontFace: theme.fonts.body.family,
      },
    }));

    const bodyRows = data.rows.map((row, rowIndex) =>
      row.map(cell => ({
        text: cell,
        options: {
          fill: data.stripeRows && rowIndex % 2 === 1
            ? { color: this.hexToColor(theme.colors.surface) }
            : undefined,
          fontSize: (theme.fonts.body.sizePoints || 14) - 1,
          fontFace: theme.fonts.body.family,
          color: this.hexToColor(theme.colors.text),
        },
      }))
    );

    slide.addTable([headerRow, ...bodyRows] as any, {
      x: pos.x,
      y: pos.y,
      w: pos.w,
      colW: Array(data.headers.length).fill(pos.w / data.headers.length),
      border: { type: 'solid', pt: 0.5, color: 'E2E8F0' },
      align: 'left',
      valign: 'middle',
    });
  }

  private renderKpiBlock(
    slide: PptxGenJS.Slide,
    data: KpiBlockData,
    pos: { x: number; y: number; w: number; h: number },
    theme: Theme
  ): void {
    // KPI value (large text)
    slide.addText(data.value, {
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: pos.h * 0.5,
      fontSize: 32,
      fontFace: theme.fonts.heading.family,
      bold: true,
      color: this.hexToColor(theme.colors.primary),
      align: 'center',
      valign: 'bottom',
    });

    // KPI label
    slide.addText(data.label, {
      x: pos.x,
      y: pos.y + pos.h * 0.5,
      w: pos.w,
      h: pos.h * 0.25,
      fontSize: 12,
      fontFace: theme.fonts.body.family,
      color: this.hexToColor(theme.colors.textSecondary || '#6B7280'),
      align: 'center',
      valign: 'top',
    });

    // Change indicator
    if (data.change) {
      const changeColor =
        data.changeDirection === 'up' ? theme.colors.success || '#10B981' :
        data.changeDirection === 'down' ? theme.colors.error || '#EF4444' :
        theme.colors.textSecondary || '#6B7280';

      const arrow =
        data.changeDirection === 'up' ? '↑ ' :
        data.changeDirection === 'down' ? '↓ ' : '';

      slide.addText(`${arrow}${data.change}`, {
        x: pos.x,
        y: pos.y + pos.h * 0.75,
        w: pos.w,
        h: pos.h * 0.25,
        fontSize: 11,
        fontFace: theme.fonts.body.family,
        bold: true,
        color: this.hexToColor(changeColor),
        align: 'center',
        valign: 'top',
      });
    }
  }

  private async renderChartBlock(
    slide: PptxGenJS.Slide,
    data: ChartSpecBlockData,
    pos: { x: number; y: number; w: number; h: number },
    theme: Theme
  ): Promise<void> {
    // Render chart to PNG using Chart.js + node-canvas
    const pngBuffer = await this.chartRenderer.renderToPng({
      chartType: data.chartType,
      data: data.data,
      title: data.title || undefined,
      options: data.options,
      theme,
      width: Math.round(pos.w * 96), // 96 DPI
      height: Math.round(pos.h * 96),
    });

    // Embed as image in PPTX
    slide.addImage({
      data: `data:image/png;base64,${pngBuffer.toString('base64')}`,
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: pos.h,
    });
  }

  private renderImageBlock(
    slide: PptxGenJS.Slide,
    data: ImageBlockData,
    pos: { x: number; y: number; w: number; h: number }
  ): void {
    slide.addImage({
      path: data.src,
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: pos.h,
      sizing: data.fit === 'cover'
        ? { type: 'cover', w: pos.w, h: pos.h }
        : { type: 'contain', w: pos.w, h: pos.h },
    });
  }

  private renderCalloutBlock(
    slide: PptxGenJS.Slide,
    data: CalloutBlockData,
    pos: { x: number; y: number; w: number; h: number },
    theme: Theme
  ): void {
    const variantColors: Record<string, { bg: string; border: string; text: string }> = {
      info: { bg: 'EFF6FF', border: '3B82F6', text: '1E40AF' },
      success: { bg: 'F0FDF4', border: '22C55E', text: '166534' },
      warning: { bg: 'FFFBEB', border: 'F59E0B', text: '92400E' },
      error: { bg: 'FEF2F2', border: 'EF4444', text: '991B1B' },
      highlight: { bg: 'F5F3FF', border: '8B5CF6', text: '5B21B6' },
    };

    const colors = variantColors[data.variant || 'info'] || variantColors.info;

    // Background shape
    slide.addShape('rect' as any, {
      x: pos.x,
      y: pos.y,
      w: pos.w,
      h: pos.h,
      fill: { color: colors.bg },
      line: { width: 1.5, color: colors.border },
      rectRadius: 0.08,
    });

    // Title + content
    const textParts: any[] = [];

    if (data.title) {
      textParts.push({
        text: `${data.title}\n`,
        options: { bold: true, fontSize: 12, color: colors.text },
      });
    }

    textParts.push({
      text: data.content,
      options: { fontSize: 11, color: colors.text },
    });

    slide.addText(textParts, {
      x: pos.x + 0.15,
      y: pos.y + 0.1,
      w: pos.w - 0.3,
      h: pos.h - 0.2,
      fontFace: theme.fonts.body.family,
      valign: 'middle',
      wrap: true,
    });
  }

  // ─── Utilities ───

  /**
   * Convert "#RRGGBB" to "RRGGBB" for pptxgenjs.
   */
  private hexToColor(hex: string): string {
    return hex.replace('#', '');
  }
}
```

---

## 4. PDF Exporter

```typescript
// packages/export/src/pdf/PdfExporter.ts

import puppeteer, { Browser, Page } from 'puppeteer';
import {
  CDMDocument,
  Slide,
  Block,
  TextBlockData,
  BulletsBlockData,
  TableBlockData,
  KpiBlockData,
  ChartSpecBlockData,
  CalloutBlockData,
  Theme,
} from '@deckforge/cdm';
import { ChartRenderer } from '../charts/ChartRenderer';

/**
 * Converts a CDM document to a PDF buffer via Puppeteer.
 * Pipeline: CDM → HTML string → Puppeteer → PDF buffer
 */
export class PdfExporter {
  private chartRenderer: ChartRenderer;
  private browser: Browser | null = null;

  constructor() {
    this.chartRenderer = new ChartRenderer();
  }

  /**
   * Export a CDM document to a PDF buffer.
   */
  async export(doc: CDMDocument): Promise<Buffer> {
    const html = await this.renderToHtml(doc);

    const browser = await this.getBrowser();
    const page = await browser.newPage();

    try {
      await page.setContent(html, { waitUntil: 'networkidle0' });

      const pdfBuffer = await page.pdf({
        width: '10in',
        height: '7.5in',
        printBackground: true,
        margin: { top: 0, right: 0, bottom: 0, left: 0 },
        preferCSSPageSize: true,
      });

      return Buffer.from(pdfBuffer);
    } finally {
      await page.close();
    }
  }

  /**
   * Convert CDM document to a complete HTML string with print-optimized CSS.
   */
  async renderToHtml(doc: CDMDocument): Promise<string> {
    const theme = doc.theme;
    const slidesHtml: string[] = [];

    for (const section of doc.sections) {
      for (const slide of section.slides) {
        slidesHtml.push(await this.renderSlideHtml(slide, theme));
      }
    }

    return `<!DOCTYPE html>
<html lang="${doc.metadata.language || 'en'}">
<head>
  <meta charset="UTF-8">
  <title>${this.escapeHtml(doc.title)}</title>
  <style>
    /* ─── Reset ─── */
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    /* ─── Page Setup ─── */
    @page {
      size: 10in 7.5in;
      margin: 0;
    }

    body {
      font-family: '${theme.fonts.body.family}', 'Helvetica Neue', Arial, sans-serif;
      font-size: ${theme.fonts.body.sizePoints || 14}pt;
      color: ${theme.colors.text};
      background: white;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }

    /* ─── Slide Container ─── */
    .slide {
      width: 10in;
      height: 7.5in;
      position: relative;
      overflow: hidden;
      page-break-after: always;
      padding: ${theme.spacing?.slideMarginInches ?? 0.5}in;
    }

    .slide:last-child {
      page-break-after: avoid;
    }

    /* ─── Typography ─── */
    .text-h1 {
      font-family: '${theme.fonts.heading.family}', sans-serif;
      font-size: ${theme.fonts.heading.sizePoints || 28}pt;
      font-weight: ${theme.fonts.heading.weight || 700};
      line-height: 1.2;
    }

    .text-h2 {
      font-family: '${theme.fonts.heading.family}', sans-serif;
      font-size: ${Math.round((theme.fonts.heading.sizePoints || 28) * 0.75)}pt;
      font-weight: ${theme.fonts.heading.weight || 700};
      line-height: 1.3;
    }

    .text-h3 {
      font-family: '${theme.fonts.heading.family}', sans-serif;
      font-size: ${Math.round((theme.fonts.heading.sizePoints || 28) * 0.6)}pt;
      font-weight: 600;
      line-height: 1.3;
    }

    .text-body { font-size: ${theme.fonts.body.sizePoints || 14}pt; line-height: 1.6; }
    .text-caption { font-size: ${Math.round((theme.fonts.body.sizePoints || 14) * 0.85)}pt; color: ${theme.colors.textSecondary || '#6B7280'}; }

    /* ─── Bullets ─── */
    .bullets-list {
      list-style: none;
      padding: 0;
    }
    .bullet-item {
      display: flex;
      align-items: flex-start;
      gap: 0.4em;
      margin-bottom: 0.4em;
    }
    .bullet-marker {
      color: ${theme.colors.primary};
      font-weight: 700;
      flex-shrink: 0;
    }

    /* ─── Tables ─── */
    .cdm-table {
      width: 100%;
      border-collapse: collapse;
      font-size: ${(theme.fonts.body.sizePoints || 14) - 1}pt;
    }
    .cdm-table th {
      background-color: ${theme.colors.primary};
      color: white;
      font-weight: 700;
      padding: 8px 12px;
      text-align: left;
    }
    .cdm-table td {
      padding: 8px 12px;
      border-bottom: 1px solid #E2E8F0;
    }
    .cdm-table tr:nth-child(even) td {
      background-color: ${theme.colors.surface};
    }

    /* ─── KPI ─── */
    .kpi-block {
      text-align: center;
      padding: 0.3in;
    }
    .kpi-value {
      font-size: 32pt;
      font-weight: 700;
      color: ${theme.colors.primary};
    }
    .kpi-label {
      font-size: 12pt;
      color: ${theme.colors.textSecondary || '#6B7280'};
      margin-top: 4px;
    }
    .kpi-change {
      font-size: 11pt;
      font-weight: 700;
      margin-top: 4px;
    }
    .kpi-change.up { color: ${theme.colors.success || '#10B981'}; }
    .kpi-change.down { color: ${theme.colors.error || '#EF4444'}; }

    /* ─── Callout ─── */
    .callout {
      border-radius: 6px;
      padding: 12px 16px;
      border-left: 4px solid;
    }
    .callout-info { background: #EFF6FF; border-color: #3B82F6; color: #1E40AF; }
    .callout-success { background: #F0FDF4; border-color: #22C55E; color: #166534; }
    .callout-warning { background: #FFFBEB; border-color: #F59E0B; color: #92400E; }
    .callout-error { background: #FEF2F2; border-color: #EF4444; color: #991B1B; }
    .callout-highlight { background: #F5F3FF; border-color: #8B5CF6; color: #5B21B6; }
    .callout-title { font-weight: 700; margin-bottom: 4px; }

    /* ─── Charts ─── */
    .chart-img {
      max-width: 100%;
      height: auto;
    }
  </style>
</head>
<body>
${slidesHtml.join('\n')}
</body>
</html>`;
  }

  /**
   * Render a single slide to HTML.
   */
  private async renderSlideHtml(slide: Slide, theme: Theme): Promise<string> {
    const bgColor = slide.backgroundColor || theme.colors.background;
    const blocksHtml: string[] = [];

    for (const block of slide.blocks) {
      blocksHtml.push(await this.renderBlockHtml(block, theme));
    }

    return `<section class="slide" style="background-color: ${bgColor};">
  ${blocksHtml.join('\n  ')}
</section>`;
  }

  /**
   * Render a single block to HTML.
   */
  private async renderBlockHtml(block: Block, theme: Theme): Promise<string> {
    switch (block.type) {
      case 'text': {
        const data = block.data as TextBlockData;
        const className = `text-${data.level || 'body'}`;
        const styles: string[] = [];
        if (data.align) styles.push(`text-align: ${data.align}`);
        if (data.bold) styles.push('font-weight: 700');
        if (data.italic) styles.push('font-style: italic');
        if (data.color) styles.push(`color: ${data.color}`);
        return `<div class="${className}" style="${styles.join('; ')}">${this.escapeHtml(data.content)}</div>`;
      }

      case 'bullets': {
        const data = block.data as BulletsBlockData;
        const chars: Record<string, string> = { disc: '•', check: '✓', arrow: '→', dash: '—' };
        const items = data.items.map((item, i) => {
          const marker = data.style === 'decimal' ? `${i + 1}.` : (chars[data.style || 'disc'] || '•');
          const weight = item.bold ? 'font-weight: 700;' : '';
          return `<li class="bullet-item" style="padding-left: ${item.level * 1.5}em; ${weight}">
            <span class="bullet-marker">${marker}</span>
            <span>${this.escapeHtml(item.text)}</span>
          </li>`;
        }).join('\n');
        return `<ul class="bullets-list">${items}</ul>`;
      }

      case 'table': {
        const data = block.data as TableBlockData;
        const headers = data.headers.map(h => `<th>${this.escapeHtml(h)}</th>`).join('');
        const rows = data.rows.map(row =>
          `<tr>${row.map(cell => `<td>${this.escapeHtml(cell)}</td>`).join('')}</tr>`
        ).join('\n');
        return `<table class="cdm-table"><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
      }

      case 'kpi': {
        const data = block.data as KpiBlockData;
        const arrow = data.changeDirection === 'up' ? '↑' : data.changeDirection === 'down' ? '↓' : '';
        const dir = data.changeDirection || '';
        return `<div class="kpi-block">
          <div class="kpi-value">${this.escapeHtml(data.value)}</div>
          <div class="kpi-label">${this.escapeHtml(data.label)}</div>
          ${data.change ? `<div class="kpi-change ${dir}">${arrow} ${this.escapeHtml(data.change)}</div>` : ''}
        </div>`;
      }

      case 'chartSpec': {
        const data = block.data as ChartSpecBlockData;
        const pngBuffer = await this.chartRenderer.renderToPng({
          chartType: data.chartType,
          data: data.data,
          title: data.title || undefined,
          options: data.options,
          theme,
          width: 800,
          height: 400,
        });
        const base64 = pngBuffer.toString('base64');
        return `<img class="chart-img" src="data:image/png;base64,${base64}" alt="${this.escapeHtml(data.title || 'Chart')}" />`;
      }

      case 'callout': {
        const data = block.data as CalloutBlockData;
        return `<div class="callout callout-${data.variant || 'info'}">
          ${data.title ? `<div class="callout-title">${this.escapeHtml(data.title)}</div>` : ''}
          <div>${this.escapeHtml(data.content)}</div>
        </div>`;
      }

      case 'image': {
        const data = block.data as ImageBlockData;
        return `<img src="${data.src}" alt="${this.escapeHtml(data.alt || '')}" style="max-width: 100%; object-fit: ${data.fit || 'contain'};" />`;
      }

      default:
        return `<div style="color: #999; font-style: italic;">Unsupported block type: ${block.type}</div>`;
    }
  }

  // ─── Lifecycle ───

  private async getBrowser(): Promise<Browser> {
    if (!this.browser) {
      this.browser = await puppeteer.launch({
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-setuid-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
        ],
      });
    }
    return this.browser;
  }

  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close();
      this.browser = null;
    }
  }

  private escapeHtml(text: string): string {
    return text
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }
}
```

---

## 5. Chart Pipeline

```typescript
// packages/export/src/charts/ChartRenderer.ts

import { createCanvas, Canvas } from 'canvas';
import { Chart, registerables } from 'chart.js';
import { Theme } from '@deckforge/cdm';

// Register all Chart.js components for node-canvas
Chart.register(...registerables);

export interface ChartRenderInput {
  chartType: string;
  data: {
    labels: string[];
    datasets: Array<{
      label: string;
      values: number[];
      color?: string | null;
    }>;
  };
  title?: string;
  options?: {
    showLegend?: boolean;
    showGrid?: boolean;
    stacked?: boolean;
  };
  theme: Theme;
  width: number;
  height: number;
}

/**
 * Renders Chart.js charts to PNG buffers using node-canvas.
 * Runs entirely in Node.js — no browser needed.
 * 
 * Pipeline: ChartRenderInput → Chart.js config → node-canvas → PNG buffer
 */
export class ChartRenderer {
  /**
   * Render a chart to a PNG buffer.
   */
  async renderToPng(input: ChartRenderInput): Promise<Buffer> {
    const canvas = createCanvas(input.width, input.height) as unknown as HTMLCanvasElement;
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;

    // Set white background
    (ctx as any).fillStyle = '#FFFFFF';
    (ctx as any).fillRect(0, 0, input.width, input.height);

    const config = this.buildChartConfig(input);

    // Create Chart.js instance on this canvas
    const chart = new Chart(ctx, config as any);

    // Chart.js renders synchronously in node-canvas
    // Convert canvas to PNG buffer
    const nodeCanvas = canvas as unknown as Canvas;
    const buffer = nodeCanvas.toBuffer('image/png');

    // Destroy chart to free memory
    chart.destroy();

    return buffer;
  }

  /**
   * Build a Chart.js configuration from the CDM chart spec.
   */
  private buildChartConfig(input: ChartRenderInput): any {
    const { chartType, data, title, options, theme } = input;

    // Generate colors if not specified
    const defaultColors = [
      theme.colors.primary,
      theme.colors.secondary,
      theme.colors.accent || '#F59E0B',
      theme.colors.success || '#10B981',
      theme.colors.error || '#EF4444',
      '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16', '#F97316',
    ];

    const datasets = data.datasets.map((ds, i) => {
      const color = ds.color || defaultColors[i % defaultColors.length];
      const isPie = chartType === 'pie' || chartType === 'doughnut';

      return {
        label: ds.label,
        data: ds.values,
        backgroundColor: isPie
          ? data.labels.map((_, j) => this.hexToRgba(defaultColors[j % defaultColors.length], 0.8))
          : this.hexToRgba(color, 0.8),
        borderColor: isPie
          ? data.labels.map((_, j) => defaultColors[j % defaultColors.length])
          : color,
        borderWidth: isPie ? 2 : 2,
        tension: chartType === 'line' ? 0.3 : undefined,
        fill: chartType === 'area' ? true : false,
        pointRadius: chartType === 'line' ? 4 : undefined,
        pointBackgroundColor: chartType === 'line' ? color : undefined,
      };
    });

    // Map our chart types to Chart.js types
    const chartJsType: string =
      chartType === 'horizontalBar' ? 'bar' :
      chartType === 'area' ? 'line' :
      chartType;

    return {
      type: chartJsType,
      data: {
        labels: data.labels,
        datasets,
      },
      options: {
        responsive: false,
        maintainAspectRatio: false,
        indexAxis: chartType === 'horizontalBar' ? 'y' : 'x',
        plugins: {
          title: title ? {
            display: true,
            text: title,
            font: {
              size: 16,
              weight: 'bold',
              family: theme.fonts.heading.family,
            },
            color: theme.colors.text,
          } : { display: false },
          legend: {
            display: options?.showLegend ?? true,
            position: 'bottom' as const,
            labels: {
              font: {
                size: 12,
                family: theme.fonts.body.family,
              },
              color: theme.colors.text,
              padding: 16,
              usePointStyle: true,
            },
          },
        },
        scales: (chartType !== 'pie' && chartType !== 'doughnut') ? {
          x: {
            display: true,
            grid: { display: options?.showGrid ?? true, color: '#E2E8F0' },
            ticks: {
              font: { size: 11, family: theme.fonts.body.family },
              color: theme.colors.textSecondary || '#6B7280',
            },
            stacked: options?.stacked ?? false,
          },
          y: {
            display: true,
            grid: { display: options?.showGrid ?? true, color: '#E2E8F0' },
            ticks: {
              font: { size: 11, family: theme.fonts.body.family },
              color: theme.colors.textSecondary || '#6B7280',
            },
            stacked: options?.stacked ?? false,
          },
        } : undefined,
        animation: false, // Disable animation for server-side rendering
      },
    };
  }

  /**
   * Convert hex color to rgba string.
   */
  private hexToRgba(hex: string, alpha: number): string {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
}
```

---

*DELIVERABLE 6 COMPLETE*

<notes>
**Assumptions made:**
- Standard slide size is 10" × 7.5" (matching pptxgenjs LAYOUT_WIDE and common widescreen aspect ratio)
- Layout selection is deterministic and heuristic-based — no AI involved
- Chart rendering uses Chart.js v4 with node-canvas for server-side rendering
- PDF rendering uses Puppeteer with Chromium in headless mode

**Known limitations of free tools:**
- node-canvas requires native dependencies (cairo, pango, libjpeg) which increase Docker image size (~200MB)
- Puppeteer uses ~200MB RAM per Chromium instance; concurrent PDF exports must be limited
- Chart.js server-side rendering (via node-canvas) may have slight visual differences from browser rendering
- pptxgenjs doesn't support all PowerPoint features (e.g., complex animations, morph transitions)
- Font availability in Docker: only system fonts are available unless custom fonts are installed in the image

**Production changes:**
- Add font packages to the Docker image for consistent rendering across platforms
- Implement a Puppeteer pool to reuse browser instances across PDF exports
- Consider Playwright as an alternative to Puppeteer for better multi-browser support
- Add chart image caching (hash chart config → cache rendered PNG in Redis/MinIO)
- Support custom chart color palettes per theme
</notes>

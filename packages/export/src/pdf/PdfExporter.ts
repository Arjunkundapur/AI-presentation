import type { CDMDocument } from '@deckforge/cdm';

/**
 * Exports CDM to PDF via Puppeteer.
 * Renders a temporary HTML page and uses page.pdf().
 */
export class PdfExporter {
    async export(doc: CDMDocument): Promise<Buffer> {
        const puppeteer = await import('puppeteer');
        const browser = await puppeteer.launch({
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
            ],
            executablePath: process.env.PUPPETEER_EXECUTABLE_PATH || undefined,
        });

        try {
            const page = await browser.newPage();
            await page.setViewport({ width: 1920, height: 1080 });

            const html = this.buildHtml(doc);
            await page.setContent(html, { waitUntil: 'networkidle0' });

            const pdf = await page.pdf({
                width: '13.33in',
                height: '7.5in',
                printBackground: true,
                margin: { top: 0, right: 0, bottom: 0, left: 0 },
            });

            return Buffer.from(pdf);
        } finally {
            await browser.close();
        }
    }

    private buildHtml(doc: CDMDocument): string {
        const { theme } = doc;
        const slides = doc.sections.flatMap((s) => s.slides);

        const slideHtml = slides
            .map(
                (slide) => `
      <div class="slide" style="background: ${slide.background?.color || slide.background?.gradient || theme.colors.background};">
        ${slide.blocks
                        .sort((a, b) => a.sortOrder - b.sortOrder)
                        .map((block) => {
                            const d = block.data as any;
                            switch (block.type) {
                                case 'text':
                                    return `<div class="block text" style="font-size:${d.fontSize || 24}px;font-weight:${d.fontWeight || 'normal'};color:${d.color || theme.colors.text};text-align:${d.align || 'left'}">${this.esc(d.content)}</div>`;
                                case 'bullets':
                                    return `<ul class="block bullets">${(d.items || []).map((i: string) => `<li>${this.esc(i)}</li>`).join('')}</ul>`;
                                case 'table':
                                    return `<table class="block table"><thead><tr>${(d.headers || []).map((h: string) => `<th>${this.esc(h)}</th>`).join('')}</tr></thead><tbody>${(d.rows || []).map((r: string[]) => `<tr>${r.map((c: string) => `<td>${this.esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
                                case 'kpi':
                                    return `<div class="block kpi"><span class="kpi-value">${this.esc(d.value)}</span><span class="kpi-label">${this.esc(d.label)}</span>${d.delta ? `<span class="kpi-delta ${d.deltaDirection}">${this.esc(d.delta)}</span>` : ''}</div>`;
                                case 'callout':
                                    return `<div class="block callout callout-${d.variant}"><strong>${this.esc(d.title || '')}</strong><p>${this.esc(d.content)}</p></div>`;
                                case 'code':
                                    return `<pre class="block code"><code>${this.esc(d.code)}</code></pre>`;
                                default:
                                    return `<div class="block">${block.type}</div>`;
                            }
                        })
                        .join('\n')}
      </div>`,
            )
            .join('\n');

        return `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;700&family=JetBrains+Mono&display=swap" rel="stylesheet">
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: '${theme.fonts.body}', sans-serif; }
  .slide {
    width: 13.33in; height: 7.5in; padding: 48px 64px;
    page-break-after: always; position: relative; overflow: hidden;
    display: flex; flex-direction: column; justify-content: center;
  }
  .text { margin: 16px 0; }
  .bullets { margin: 16px 0 16px 32px; list-style: disc; }
  .bullets li { font-size: 20px; color: ${theme.colors.text}; margin: 8px 0; }
  .table { width: 100%; border-collapse: collapse; margin: 16px 0; }
  .table th { background: ${theme.colors.primary}; color: #fff; padding: 10px; text-align: left; }
  .table td { padding: 10px; border-bottom: 1px solid ${theme.colors.surface}; color: ${theme.colors.text}; }
  .kpi { text-align: center; padding: 24px; }
  .kpi-value { display: block; font-size: 48px; font-weight: 700; color: ${theme.colors.primary}; }
  .kpi-label { display: block; font-size: 18px; color: ${theme.colors.textSecondary}; margin-top: 8px; }
  .kpi-delta { display: block; font-size: 16px; margin-top: 4px; }
  .kpi-delta.up { color: #10B981; } .kpi-delta.down { color: #EF4444; }
  .callout { padding: 20px; border-radius: 8px; margin: 16px 0; }
  .callout-info { background: rgba(59,130,246,0.15); border-left: 4px solid #3B82F6; color: ${theme.colors.text}; }
  .callout-warning { background: rgba(245,158,11,0.15); border-left: 4px solid #F59E0B; color: ${theme.colors.text}; }
  .callout-success { background: rgba(16,185,129,0.15); border-left: 4px solid #10B981; color: ${theme.colors.text}; }
  .callout-error { background: rgba(239,68,68,0.15); border-left: 4px solid #EF4444; color: ${theme.colors.text}; }
  .code { background: #0F172A; padding: 16px; border-radius: 8px; overflow-x: auto; }
  .code code { font-family: '${theme.fonts.mono}', monospace; font-size: 14px; color: #E2E8F0; }
</style></head><body>${slideHtml}</body></html>`;
    }

    private esc(str: string): string {
        return str
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }
}

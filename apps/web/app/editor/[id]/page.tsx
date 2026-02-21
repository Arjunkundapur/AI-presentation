'use client';

import { useState, useEffect, use } from 'react';
import { useRouter } from 'next/navigation';
import { api } from '../../../../lib/api';
import type { Slide, Block, Section } from '@deckforge/cdm';

function BlockRenderer({ block }: { block: Block }) {
    const d = block.data as any;
    switch (block.type) {
        case 'text':
            return (
                <div className="block block-text"
                    style={{ fontSize: d.fontSize || 24, fontWeight: d.fontWeight || 'normal', color: d.color, textAlign: d.align || 'left' }}>
                    {d.content}
                </div>
            );
        case 'bullets':
            return (
                <ul className="block block-bullets" style={{ listStyle: d.ordered ? 'decimal' : 'disc' }}>
                    {(d.items || []).map((item: string, i: number) => <li key={i}>{item}</li>)}
                </ul>
            );
        case 'table':
            return (
                <table className="block block-table">
                    <thead><tr>{(d.headers || []).map((h: string, i: number) => <th key={i}>{h}</th>)}</tr></thead>
                    <tbody>{(d.rows || []).map((row: string[], ri: number) => (
                        <tr key={ri}>{row.map((cell, ci) => <td key={ci}>{cell}</td>)}</tr>
                    ))}</tbody>
                </table>
            );
        case 'kpi':
            return (
                <div className="block block-kpi">
                    <div className="block-kpi-value">{d.value}</div>
                    <div className="block-kpi-label">{d.label}</div>
                    {d.delta && <div className={`block-kpi-delta ${d.deltaDirection || ''}`}>{d.deltaDirection === 'up' ? '▲' : d.deltaDirection === 'down' ? '▼' : '●'} {d.delta}</div>}
                </div>
            );
        case 'callout':
            return (
                <div className={`block block-callout ${d.variant || 'info'}`}>
                    {d.title && <strong>{d.title}</strong>}
                    <p>{d.content}</p>
                </div>
            );
        case 'code':
            return <pre className="block block-code"><code>{d.code}</code></pre>;
        case 'divider':
            return <hr className="block block-divider" />;
        case 'chart':
            return (
                <div className="block" style={{ textAlign: 'center', padding: '20px', color: 'var(--text-muted)' }}>
                    📊 {d.title || d.chartType} Chart · {d.datasets?.length || 0} dataset(s)
                </div>
            );
        case 'image':
            return d.src ? <img src={d.src} alt={d.alt || ''} style={{ maxWidth: '100%', borderRadius: 'var(--radius-sm)', objectFit: d.fit || 'cover' }} /> :
                <div className="block" style={{ textAlign: 'center', color: 'var(--text-muted)' }}>🖼️ Image placeholder</div>;
        default:
            return <div className="block">{block.type}</div>;
    }
}

export default function EditorPage({ params }: { params: Promise<{ id: string }> }) {
    const { id } = use(params);
    const router = useRouter();
    const [doc, setDoc] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [activeSlideIndex, setActiveSlideIndex] = useState(0);
    const [activeSectionIndex, setActiveSectionIndex] = useState(0);
    const [aiInstruction, setAiInstruction] = useState('');
    const [aiLoading, setAiLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [exporting, setExporting] = useState(false);

    useEffect(() => { loadDoc(); }, [id]);

    async function loadDoc() {
        try {
            const data = await api(`/documents/${id}`);
            setDoc(data);
        } catch {
            router.push('/dashboard');
        } finally {
            setLoading(false);
        }
    }

    async function saveDoc() {
        setSaving(true);
        try {
            await api(`/documents/${id}`, {
                method: 'PUT',
                body: JSON.stringify({ content: doc.content }),
            });
        } catch (err: any) {
            alert(err.message);
        } finally {
            setSaving(false);
        }
    }

    async function exportDoc(format: 'pptx' | 'pdf') {
        setExporting(true);
        try {
            const result = await api(`/documents/${id}/export`, {
                method: 'POST',
                body: JSON.stringify({ format }),
            });
            alert(`Export queued! Job ID: ${result.exportJobId}`);
        } catch (err: any) {
            alert(err.message);
        } finally {
            setExporting(false);
        }
    }

    async function aiEdit() {
        if (!aiInstruction.trim()) return;
        setAiLoading(true);
        try {
            const slide = currentSlide;
            const result = await api('/ai/edit', {
                method: 'POST',
                body: JSON.stringify({ slide, instruction: aiInstruction }),
            });
            // Apply AI response back to document
            const updated = { ...doc };
            updated.content.sections[activeSectionIndex].slides[activeSlideIndex] = result.slide;
            setDoc(updated);
            setAiInstruction('');
        } catch (err: any) {
            alert(err.message);
        } finally {
            setAiLoading(false);
        }
    }

    if (loading) return <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}><div className="spinner" /></div>;
    if (!doc) return null;

    const sections: Section[] = doc.content?.sections || [];
    const currentSection = sections[activeSectionIndex];
    const slides: Slide[] = currentSection?.slides || [];
    const currentSlide = slides[activeSlideIndex];

    return (
        <div>
            {/* Top bar */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 20px', background: 'var(--bg-card)', borderBottom: '1px solid var(--border)' }}>
                <div className="flex items-center gap-3">
                    <button className="btn btn-ghost" onClick={() => router.push('/dashboard')}>← Back</button>
                    <h1 style={{ fontSize: '16px', fontWeight: 700 }}>{doc.title}</h1>
                    <span className="badge">v{doc.currentVersion}</span>
                </div>
                <div className="flex gap-2">
                    <button className="btn btn-secondary" onClick={() => exportDoc('pptx')} disabled={exporting}>📥 PPTX</button>
                    <button className="btn btn-secondary" onClick={() => exportDoc('pdf')} disabled={exporting}>📄 PDF</button>
                    <button className="btn btn-primary" onClick={saveDoc} disabled={saving}>
                        {saving ? 'Saving…' : '💾 Save'}
                    </button>
                </div>
            </div>

            {/* Editor Layout */}
            <div className="editor-layout">
                {/* Left: Slide Thumbnails */}
                <div className="slide-panel">
                    {sections.map((section, si) => (
                        <div key={section.id || si}>
                            <div className="text-xs text-muted" style={{ fontWeight: 700, padding: '8px 4px', textTransform: 'uppercase', letterSpacing: '1px' }}>
                                {section.title}
                            </div>
                            {section.slides.map((slide, sli) => (
                                <div key={slide.id || sli}
                                    className={`slide-thumb ${si === activeSectionIndex && sli === activeSlideIndex ? 'active' : ''}`}
                                    onClick={() => { setActiveSectionIndex(si); setActiveSlideIndex(sli); }}>
                                    <span>{sli + 1}</span>
                                </div>
                            ))}
                        </div>
                    ))}
                </div>

                {/* Center: Canvas */}
                <div className="canvas-area">
                    {currentSlide ? (
                        <div className="slide-canvas" style={{ background: currentSlide.background?.color || currentSlide.background?.gradient || 'var(--bg-card)' }}>
                            {currentSlide.blocks
                                .sort((a, b) => a.sortOrder - b.sortOrder)
                                .map((block) => <BlockRenderer key={block.id} block={block} />)}
                        </div>
                    ) : (
                        <div className="empty-state">
                            <p>No slide selected</p>
                        </div>
                    )}
                </div>

                {/* Right: Properties + AI */}
                <div className="properties-panel">
                    <h3>Slide Properties</h3>
                    {currentSlide && (
                        <div>
                            <div className="form-group">
                                <label className="form-label">Layout</label>
                                <div className="badge">{currentSlide.layout}</div>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Blocks</label>
                                <div className="text-sm text-muted">{currentSlide.blocks.length} block(s)</div>
                            </div>
                            {currentSlide.speakerNotes && (
                                <div className="form-group">
                                    <label className="form-label">Speaker Notes</label>
                                    <p className="text-sm text-muted">{currentSlide.speakerNotes}</p>
                                </div>
                            )}
                        </div>
                    )}

                    <div style={{ marginTop: '24px' }}>
                        <div className="ai-panel">
                            <div className="ai-panel-title">🧠 AI Edit</div>
                            <textarea className="textarea" value={aiInstruction} onChange={(e) => setAiInstruction(e.target.value)}
                                placeholder="e.g. Add a KPI block showing revenue growth" rows={3}
                                onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && (e.preventDefault(), aiEdit())} />
                            <button className="btn btn-primary" style={{ width: '100%', marginTop: '8px', justifyContent: 'center' }}
                                onClick={aiEdit} disabled={aiLoading}>
                                {aiLoading ? '🧠 Thinking…' : '🧠 Apply'}
                            </button>
                        </div>
                    </div>

                    <div style={{ marginTop: '24px' }}>
                        <h3>Block Details</h3>
                        {currentSlide?.blocks
                            .sort((a, b) => a.sortOrder - b.sortOrder)
                            .map((block, i) => (
                                <div key={block.id || i} className="card" style={{ padding: '12px', marginBottom: '8px' }}>
                                    <div className="flex items-center justify-between">
                                        <span className="badge">{block.type}</span>
                                        <span className="text-xs text-muted">#{block.sortOrder}</span>
                                    </div>
                                </div>
                            ))}
                    </div>
                </div>
            </div>
        </div>
    );
}

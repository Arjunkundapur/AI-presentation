'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { api, clearTokens } from '../../lib/api';

interface Doc {
    id: string;
    title: string;
    currentVersion: number;
    createdAt: string;
    updatedAt: string;
}

export default function DashboardPage() {
    const router = useRouter();
    const [docs, setDocs] = useState<Doc[]>([]);
    const [loading, setLoading] = useState(true);
    const [showCreate, setShowCreate] = useState(false);
    const [newTitle, setNewTitle] = useState('');
    const [aiPrompt, setAiPrompt] = useState('');
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        loadDocs();
    }, []);

    async function loadDocs() {
        try {
            const data = await api('/documents');
            setDocs(data.data);
        } catch {
            router.push('/login');
        } finally {
            setLoading(false);
        }
    }

    async function createDoc() {
        if (!newTitle.trim()) return;
        setCreating(true);
        try {
            const doc = await api('/documents', {
                method: 'POST',
                body: JSON.stringify({ title: newTitle }),
            });
            router.push(`/editor/${doc.id}`);
        } catch (err: any) {
            alert(err.message);
        } finally {
            setCreating(false);
        }
    }

    async function createWithAI() {
        if (!aiPrompt.trim()) return;
        setCreating(true);
        try {
            const aiResult = await api('/ai/generate', {
                method: 'POST',
                body: JSON.stringify({ prompt: aiPrompt, slideCount: 5 }),
            });
            const doc = await api('/documents', {
                method: 'POST',
                body: JSON.stringify({ title: aiPrompt.slice(0, 60) }),
            });
            // Update with AI content
            await api(`/documents/${doc.id}`, {
                method: 'PUT',
                body: JSON.stringify({
                    content: {
                        cdmVersion: '1.0.0',
                        title: aiPrompt.slice(0, 60),
                        theme: aiResult.content.theme || {
                            name: 'Default', colors: { primary: '#2563EB', secondary: '#7C3AED', accent: '#F59E0B', background: '#0F172A', surface: '#1E293B', text: '#F8FAFC', textSecondary: '#94A3B8' },
                            fonts: { heading: 'Inter', body: 'Inter', mono: 'JetBrains Mono' },
                        },
                        sections: aiResult.content.sections || [],
                    },
                }),
            });
            router.push(`/editor/${doc.id}`);
        } catch (err: any) {
            alert(err.message);
        } finally {
            setCreating(false);
        }
    }

    function timeAgo(dateStr: string): string {
        const diff = Date.now() - new Date(dateStr).getTime();
        const mins = Math.floor(diff / 60000);
        if (mins < 60) return `${mins}m ago`;
        const hrs = Math.floor(mins / 60);
        if (hrs < 24) return `${hrs}h ago`;
        return `${Math.floor(hrs / 24)}d ago`;
    }

    return (
        <div className="app-layout">
            <nav className="sidebar">
                <div className="sidebar-logo">DeckForge</div>
                <div className="nav-section">Main</div>
                <div className="nav-item active">📄 Documents</div>
                <div className="nav-item" onClick={() => { }}>📐 Templates</div>
                <div className="nav-item" onClick={() => { }}>🔌 Data Sources</div>
                <div className="nav-item" onClick={() => { }}>⚙️ Workflows</div>
                <div style={{ flex: 1 }} />
                <div className="nav-section">Account</div>
                <div className="nav-item" onClick={() => { clearTokens(); router.push('/login'); }}>🚪 Sign Out</div>
            </nav>

            <div className="header">
                <h2 style={{ fontSize: '20px', fontWeight: 700 }}>Documents</h2>
                <div className="flex gap-2">
                    <button className="btn btn-secondary" onClick={() => setShowCreate(!showCreate)}>+ New</button>
                </div>
            </div>

            <main className="main-content" style={{ marginTop: '65px' }}>
                {showCreate && (
                    <div className="card mb-6" style={{ maxWidth: '600px' }}>
                        <div className="mb-4">
                            <label className="form-label">Document Title</label>
                            <div className="flex gap-2">
                                <input className="input" value={newTitle} onChange={(e) => setNewTitle(e.target.value)}
                                    placeholder="Q4 Sales Report" onKeyDown={(e) => e.key === 'Enter' && createDoc()} />
                                <button className="btn btn-primary" onClick={createDoc} disabled={creating}>Create</button>
                            </div>
                        </div>
                        <div className="ai-panel">
                            <div className="ai-panel-title">🧠 Or generate with AI</div>
                            <div className="flex gap-2">
                                <input className="input" value={aiPrompt} onChange={(e) => setAiPrompt(e.target.value)}
                                    placeholder="Create a quarterly revenue presentation with charts…"
                                    onKeyDown={(e) => e.key === 'Enter' && createWithAI()} />
                                <button className="btn btn-primary" onClick={createWithAI} disabled={creating}>Generate</button>
                            </div>
                        </div>
                    </div>
                )}

                {loading ? (
                    <div style={{ display: 'flex', justifyContent: 'center', padding: '60px' }}>
                        <div className="spinner" />
                    </div>
                ) : docs.length === 0 ? (
                    <div className="empty-state">
                        <div className="empty-state-icon">📊</div>
                        <h3>No documents yet</h3>
                        <p style={{ maxWidth: '400px', margin: '0 auto', lineHeight: 1.6 }}>
                            Create your first presentation or generate one with AI.
                        </p>
                        <button className="btn btn-primary" style={{ marginTop: '20px' }} onClick={() => setShowCreate(true)}>
                            Create Document
                        </button>
                    </div>
                ) : (
                    <div className="doc-grid">
                        {docs.map((doc) => (
                            <div key={doc.id} className="card doc-card" onClick={() => router.push(`/editor/${doc.id}`)}>
                                <div className="doc-card-thumb">📊</div>
                                <div className="doc-card-body">
                                    <div className="doc-card-title">{doc.title}</div>
                                    <div className="doc-card-meta">
                                        v{doc.currentVersion} · {timeAgo(doc.updatedAt)}
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </main>
        </div>
    );
}

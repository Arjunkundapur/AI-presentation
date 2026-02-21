'use client';

import { useRouter } from 'next/navigation';

export default function LandingPage() {
    const router = useRouter();

    return (
        <div className="auth-page" style={{ flexDirection: 'column', gap: '40px' }}>
            <div style={{ textAlign: 'center', maxWidth: '640px' }}>
                <div style={{ fontSize: '48px', fontWeight: 800, marginBottom: '8px' }}>
                    <span style={{ background: 'linear-gradient(135deg, #2563EB, #7C3AED)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                        DeckForge
                    </span>
                </div>
                <p style={{ fontSize: '20px', color: 'var(--text-secondary)', lineHeight: 1.6, marginBottom: '32px' }}>
                    AI-Powered Presentations. Self-hosted. Zero paid APIs.<br />
                    Turn your data into stunning decks in seconds.
                </p>
                <div className="flex items-center gap-3" style={{ justifyContent: 'center' }}>
                    <button className="btn btn-primary" style={{ fontSize: '16px', padding: '14px 32px' }}
                        onClick={() => router.push('/register')}>
                        Get Started
                    </button>
                    <button className="btn btn-secondary" style={{ fontSize: '16px', padding: '14px 32px' }}
                        onClick={() => router.push('/login')}>
                        Sign In
                    </button>
                </div>
            </div>

            <div className="flex gap-4" style={{ flexWrap: 'wrap', justifyContent: 'center', maxWidth: '900px' }}>
                {[
                    { icon: '🧠', title: 'Local AI', desc: 'Ollama-powered — Mistral, LLaMA, Gemma. No cloud APIs.' },
                    { icon: '📊', title: 'Data-Driven', desc: 'Connect Postgres, Google Sheets. Live data in your slides.' },
                    { icon: '⚡', title: 'Export Anywhere', desc: 'PPTX, PDF exports. Schedule automated report delivery.' },
                    { icon: '🎨', title: '10+ Layouts', desc: 'KPI rows, charts, comparisons. Smart layout selection.' },
                ].map((f) => (
                    <div key={f.title} className="card" style={{ flex: '1 1 200px', minWidth: '200px', maxWidth: '220px', textAlign: 'center' }}>
                        <div style={{ fontSize: '36px', marginBottom: '12px' }}>{f.icon}</div>
                        <div style={{ fontWeight: 700, marginBottom: '4px' }}>{f.title}</div>
                        <div className="text-sm text-muted">{f.desc}</div>
                    </div>
                ))}
            </div>
        </div>
    );
}

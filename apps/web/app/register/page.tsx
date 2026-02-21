'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, setTokens } from '../../lib/api';

export default function RegisterPage() {
    const router = useRouter();
    const [form, setForm] = useState({ email: '', password: '', displayName: '', workspaceName: '' });
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');
        try {
            const data = await api('/auth/register', {
                method: 'POST',
                body: JSON.stringify(form),
            });
            setTokens(data.accessToken, data.refreshToken);
            router.push('/dashboard');
        } catch (err: any) {
            setError(err.message || 'Registration failed');
        } finally {
            setLoading(false);
        }
    };

    const update = (field: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
        setForm({ ...form, [field]: e.target.value });

    return (
        <div className="auth-page">
            <div className="auth-card">
                <h1 className="auth-title">
                    <span style={{ background: 'linear-gradient(135deg, #2563EB, #7C3AED)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                        Create Workspace
                    </span>
                </h1>
                <p className="auth-subtitle">Start building AI-powered presentations</p>

                <form onSubmit={handleSubmit}>
                    <div className="form-group">
                        <label className="form-label">Display Name</label>
                        <input className="input" value={form.displayName} onChange={update('displayName')} placeholder="Jane Doe" required />
                    </div>
                    <div className="form-group">
                        <label className="form-label">Email</label>
                        <input className="input" type="email" value={form.email} onChange={update('email')} placeholder="jane@company.com" required />
                    </div>
                    <div className="form-group">
                        <label className="form-label">Password</label>
                        <input className="input" type="password" value={form.password} onChange={update('password')} placeholder="Min 8 characters" required minLength={8} />
                    </div>
                    <div className="form-group">
                        <label className="form-label">Workspace Name</label>
                        <input className="input" value={form.workspaceName} onChange={update('workspaceName')} placeholder="My Company" required />
                    </div>
                    {error && <p style={{ color: 'var(--error)', fontSize: '13px', marginBottom: '12px' }}>{error}</p>}
                    <button className="btn btn-primary" type="submit" disabled={loading}
                        style={{ width: '100%', justifyContent: 'center', marginTop: '8px', padding: '12px' }}>
                        {loading ? 'Creating…' : 'Create Workspace'}
                    </button>
                </form>

                <p style={{ textAlign: 'center', marginTop: '20px', fontSize: '13px', color: 'var(--text-muted)' }}>
                    Have an account?{' '}
                    <a href="/login" style={{ fontWeight: 600 }}>Sign in</a>
                </p>
            </div>
        </div>
    );
}

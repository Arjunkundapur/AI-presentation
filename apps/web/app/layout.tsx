import './globals.css';
import { Metadata } from 'next';

export const metadata: Metadata = {
    title: 'DeckForge — AI-Powered Presentations',
    description: 'Create stunning, data-driven presentations with AI. Self-hosted, open-source, zero paid services.',
    icons: { icon: '/favicon.ico' },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
    return (
        <html lang="en">
            <body>{children}</body>
        </html>
    );
}

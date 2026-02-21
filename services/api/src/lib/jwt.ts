import jwt from 'jsonwebtoken';

const JWT_SECRET = process.env.JWT_SECRET || 'CHANGE_ME_IN_PRODUCTION';
const ACCESS_TOKEN_TTL = '15m';
const REFRESH_TOKEN_TTL = '7d';

export interface TokenPayload {
    sub: string;
    workspaceId: string;
    role: string;
    type: 'access' | 'refresh';
}

export function signAccessToken(payload: Omit<TokenPayload, 'type'>): string {
    return jwt.sign({ ...payload, type: 'access' }, JWT_SECRET, {
        expiresIn: ACCESS_TOKEN_TTL,
        issuer: 'deckforge',
    });
}

export function signRefreshToken(payload: Omit<TokenPayload, 'type'>): string {
    return jwt.sign({ ...payload, type: 'refresh' }, JWT_SECRET, {
        expiresIn: REFRESH_TOKEN_TTL,
        issuer: 'deckforge',
    });
}

export function verifyToken(token: string): TokenPayload {
    return jwt.verify(token, JWT_SECRET, { issuer: 'deckforge' }) as TokenPayload;
}

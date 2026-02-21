# Data Connectors — DeckForge

---

## 1. Connector Architecture

```
                          ┌─────────────────┐
                          │  ConnectorFactory│
                          │    .create()     │
                          └────────┬────────┘
                                   │
                     ┌─────────────┴─────────────┐
                     ▼                           ▼
          ┌──────────────────┐      ┌──────────────────────┐
          │ PostgresConnector│      │ GoogleSheetsConnector │
          │ (node-postgres)  │      │ (googleapis/sheets)   │
          └──────────────────┘      └──────────────────────┘
                     │                           │
                     ▼                           ▼
          ┌──────────────────┐      ┌──────────────────────┐
          │     pg.Pool      │      │  OAuth2  + Sheets API│
          │  Connection Pool │      │  (Service Account)   │
          └──────────────────┘      └──────────────────────┘

Credential Flow:
  User input → AES-256-GCM encrypt → Postgres (credentials_meta table)
  Query time → decrypt → inject into connector → query → discard plaintext
```

---

## 2. DataConnector Interface

```typescript
// services/api/src/connectors/DataConnector.ts

export interface ConnectorConfig {
  [key: string]: unknown;
}

export interface DecryptedCredentials {
  [key: string]: string;
}

export interface ColumnMeta {
  name: string;
  type: string;
}

export interface QueryResult {
  columns: ColumnMeta[];
  rows: unknown[][];
  rowCount: number;
  executionMs: number;
}

export interface TestResult {
  success: boolean;
  latencyMs: number;
  error?: string;
  tables?: string[];
}

/**
 * Base interface for all data connectors.
 * Every connector implements: connect, test, execute, listTables, disconnect.
 */
export interface DataConnector {
  readonly type: string;

  connect(config: ConnectorConfig, credentials: DecryptedCredentials): Promise<void>;
  test(): Promise<TestResult>;
  execute(queryText: string, parameters?: unknown[]): Promise<QueryResult>;
  listTables(): Promise<string[]>;
  disconnect(): Promise<void>;
}
```

---

## 3. PostgreSQL Connector

```typescript
// services/api/src/connectors/PostgresConnector.ts

import { Pool, PoolConfig, QueryResult as PgResult } from 'pg';
import {
  DataConnector,
  ConnectorConfig,
  DecryptedCredentials,
  QueryResult,
  TestResult,
  ColumnMeta,
} from './DataConnector';
import { logger } from '../lib/logger';

/**
 * PostgreSQL connector using node-postgres (pg).
 * Features:
 * - Connection pooling (max 5 connections per data source)
 * - Query timeout (30s default)
 * - Read-only transaction isolation
 * - Statement-level parameterized queries (SQL injection safe)
 */
export class PostgresConnector implements DataConnector {
  readonly type = 'POSTGRESQL';
  private pool: Pool | null = null;
  private config: ConnectorConfig = {};

  async connect(config: ConnectorConfig, credentials: DecryptedCredentials): Promise<void> {
    this.config = config;

    const poolConfig: PoolConfig = {
      host: config.host as string,
      port: (config.port as number) || 5432,
      database: config.database as string,
      user: config.username as string || credentials.username,
      password: credentials.password,
      ssl: config.ssl ? { rejectUnauthorized: config.sslRejectUnauthorized !== false } : false,
      max: 5,                    // Max connections in pool
      idleTimeoutMillis: 30000,  // Close idle connections after 30s
      connectionTimeoutMillis: 10000,
      statement_timeout: 30000,  // Kill queries after 30s
    };

    this.pool = new Pool(poolConfig);

    // Verify the connection works
    const client = await this.pool.connect();
    try {
      await client.query('SELECT 1');
    } finally {
      client.release();
    }

    logger.info({ host: config.host, database: config.database }, 'PostgreSQL connector connected');
  }

  async test(): Promise<TestResult> {
    if (!this.pool) {
      return { success: false, latencyMs: 0, error: 'Not connected' };
    }

    const start = performance.now();
    try {
      const client = await this.pool.connect();
      try {
        await client.query('SELECT 1');
        const tables = await this.listTables();
        const latencyMs = Math.round(performance.now() - start);
        return { success: true, latencyMs, tables };
      } finally {
        client.release();
      }
    } catch (error) {
      const latencyMs = Math.round(performance.now() - start);
      return {
        success: false,
        latencyMs,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  async execute(queryText: string, parameters?: unknown[]): Promise<QueryResult> {
    if (!this.pool) throw new Error('PostgreSQL connector not connected');

    // Enforce read-only at the transaction level
    const client = await this.pool.connect();
    const start = performance.now();

    try {
      await client.query('BEGIN TRANSACTION READ ONLY');
      const result: PgResult = await client.query(queryText, parameters || []);
      await client.query('COMMIT');

      const columns: ColumnMeta[] = result.fields.map(f => ({
        name: f.name,
        type: this.pgTypeToString(f.dataTypeID),
      }));

      const rows = result.rows.map(row =>
        columns.map(col => row[col.name])
      );

      return {
        columns,
        rows,
        rowCount: result.rowCount ?? 0,
        executionMs: Math.round(performance.now() - start),
      };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async listTables(): Promise<string[]> {
    if (!this.pool) throw new Error('PostgreSQL connector not connected');

    const result = await this.pool.query(`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_type = 'BASE TABLE'
      ORDER BY table_name
    `);

    return result.rows.map(r => r.table_name);
  }

  async disconnect(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
      logger.info({ host: this.config.host }, 'PostgreSQL connector disconnected');
    }
  }

  /**
   * Map PostgreSQL OID type IDs to readable type names.
   */
  private pgTypeToString(oid: number): string {
    const typeMap: Record<number, string> = {
      16: 'boolean',
      20: 'bigint',
      21: 'smallint',
      23: 'integer',
      25: 'text',
      700: 'real',
      701: 'double',
      1043: 'varchar',
      1082: 'date',
      1114: 'timestamp',
      1184: 'timestamptz',
      1700: 'numeric',
      3802: 'jsonb',
    };
    return typeMap[oid] || 'text';
  }
}
```

---

## 4. Google Sheets Connector

```typescript
// services/api/src/connectors/GoogleSheetsConnector.ts

import { google, sheets_v4 } from 'googleapis';
import {
  DataConnector,
  ConnectorConfig,
  DecryptedCredentials,
  QueryResult,
  TestResult,
  ColumnMeta,
} from './DataConnector';
import { logger } from '../lib/logger';

/**
 * Google Sheets connector using the googleapis npm package.
 * Authentication: Service Account JSON key (base64-encoded in credentials).
 * 
 * "Queries" are sheet ranges expressed as A1 notation (e.g., "Sheet1!A1:D100").
 * Row 1 is treated as column headers.
 */
export class GoogleSheetsConnector implements DataConnector {
  readonly type = 'GOOGLE_SHEETS';
  private sheets: sheets_v4.Sheets | null = null;
  private spreadsheetId: string = '';

  async connect(config: ConnectorConfig, credentials: DecryptedCredentials): Promise<void> {
    this.spreadsheetId = config.spreadsheetId as string;

    // Parse service account credentials (stored as base64-encoded JSON)
    const keyJson = JSON.parse(
      Buffer.from(credentials.serviceAccountKey, 'base64').toString('utf-8')
    );

    const auth = new google.auth.GoogleAuth({
      credentials: keyJson,
      scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
    });

    this.sheets = google.sheets({ version: 'v4', auth });

    // Verify access by reading spreadsheet metadata
    await this.sheets.spreadsheets.get({ spreadsheetId: this.spreadsheetId });

    logger.info({ spreadsheetId: this.spreadsheetId }, 'Google Sheets connector connected');
  }

  async test(): Promise<TestResult> {
    if (!this.sheets) {
      return { success: false, latencyMs: 0, error: 'Not connected' };
    }

    const start = performance.now();
    try {
      const response = await this.sheets.spreadsheets.get({
        spreadsheetId: this.spreadsheetId,
      });

      const tables = response.data.sheets?.map(s => s.properties?.title || 'Untitled') || [];
      const latencyMs = Math.round(performance.now() - start);

      return { success: true, latencyMs, tables };
    } catch (error) {
      const latencyMs = Math.round(performance.now() - start);
      return {
        success: false,
        latencyMs,
        error: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }

  /**
   * Execute a "query" against Google Sheets.
   * queryText = A1 notation range, e.g. "Sheet1!A1:D100"
   * Parameters are not supported for Sheets (ignored).
   */
  async execute(queryText: string, _parameters?: unknown[]): Promise<QueryResult> {
    if (!this.sheets) throw new Error('Google Sheets connector not connected');

    const start = performance.now();

    const response = await this.sheets.spreadsheets.values.get({
      spreadsheetId: this.spreadsheetId,
      range: queryText,
      valueRenderOption: 'UNFORMATTED_VALUE',
      dateTimeRenderOption: 'FORMATTED_STRING',
    });

    const values = response.data.values || [];
    if (values.length === 0) {
      return { columns: [], rows: [], rowCount: 0, executionMs: Math.round(performance.now() - start) };
    }

    // First row = headers
    const headerRow = values[0].map(String);
    const columns: ColumnMeta[] = headerRow.map(name => ({
      name,
      type: 'text', // Sheets doesn't provide type info
    }));

    // Remaining rows = data
    const rows = values.slice(1).map(row =>
      headerRow.map((_, colIdx) => row[colIdx] ?? null)
    );

    // Infer column types from first data row
    if (rows.length > 0) {
      for (let i = 0; i < columns.length; i++) {
        const sample = rows[0][i];
        if (typeof sample === 'number') columns[i].type = 'numeric';
        else if (typeof sample === 'boolean') columns[i].type = 'boolean';
      }
    }

    return {
      columns,
      rows,
      rowCount: rows.length,
      executionMs: Math.round(performance.now() - start),
    };
  }

  async listTables(): Promise<string[]> {
    if (!this.sheets) throw new Error('Google Sheets connector not connected');

    const response = await this.sheets.spreadsheets.get({
      spreadsheetId: this.spreadsheetId,
    });

    return response.data.sheets?.map(s => s.properties?.title || 'Untitled') || [];
  }

  async disconnect(): Promise<void> {
    this.sheets = null;
    logger.info({ spreadsheetId: this.spreadsheetId }, 'Google Sheets connector disconnected');
  }
}
```

---

## 5. Connector Factory

```typescript
// services/api/src/connectors/ConnectorFactory.ts

import { DataConnector } from './DataConnector';
import { PostgresConnector } from './PostgresConnector';
import { GoogleSheetsConnector } from './GoogleSheetsConnector';

const CONNECTOR_REGISTRY: Record<string, new () => DataConnector> = {
  POSTGRESQL: PostgresConnector,
  GOOGLE_SHEETS: GoogleSheetsConnector,
};

/**
 * Factory for creating data connectors by type.
 * Adding a new connector = add one class + one entry in CONNECTOR_REGISTRY.
 */
export function createConnector(type: string): DataConnector {
  const ConnectorClass = CONNECTOR_REGISTRY[type];
  if (!ConnectorClass) {
    throw new Error(`Unsupported data source type: ${type}. Supported: ${Object.keys(CONNECTOR_REGISTRY).join(', ')}`);
  }
  return new ConnectorClass();
}
```

---

## 6. Credential Encryption

```typescript
// services/api/src/lib/credentialVault.ts

import crypto from 'node:crypto';
import { logger } from './logger';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // Recommended for GCM
const TAG_LENGTH = 16;

/**
 * AES-256-GCM encryption/decryption for data source credentials.
 * 
 * Key derivation: DECKFORGE_CREDENTIAL_KEY env var (32 bytes, hex-encoded).
 * Storage format: base64(IV || ciphertext || authTag)
 * 
 * This runs entirely locally — no external KMS dependency.
 */
export class CredentialVault {
  private key: Buffer;

  constructor() {
    const keyHex = process.env.DECKFORGE_CREDENTIAL_KEY;
    if (!keyHex || keyHex.length !== 64) {
      throw new Error(
        'DECKFORGE_CREDENTIAL_KEY must be a 64-character hex string (32 bytes). ' +
        'Generate with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"'
      );
    }
    this.key = Buffer.from(keyHex, 'hex');
  }

  /**
   * Encrypt a credentials object to a base64 string for storage.
   */
  encrypt(credentials: Record<string, string>): string {
    const plaintext = JSON.stringify(credentials);
    const iv = crypto.randomBytes(IV_LENGTH);

    const cipher = crypto.createCipheriv(ALGORITHM, this.key, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();

    // Pack: IV || ciphertext || authTag
    const packed = Buffer.concat([iv, encrypted, authTag]);
    return packed.toString('base64');
  }

  /**
   * Decrypt a base64 string back to a credentials object.
   */
  decrypt(encryptedBase64: string): Record<string, string> {
    const packed = Buffer.from(encryptedBase64, 'base64');

    const iv = packed.subarray(0, IV_LENGTH);
    const authTag = packed.subarray(packed.length - TAG_LENGTH);
    const ciphertext = packed.subarray(IV_LENGTH, packed.length - TAG_LENGTH);

    const decipher = crypto.createDecipheriv(ALGORITHM, this.key, iv);
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);

    return JSON.parse(decrypted.toString('utf8'));
  }

  /**
   * Rotate the encryption key for a list of encrypted values.
   * Returns re-encrypted values with the new key.
   */
  rotateKey(
    encryptedValues: string[],
    newKeyHex: string
  ): string[] {
    const newVault = new CredentialVault();
    // Temporarily override key on new vault
    (newVault as any).key = Buffer.from(newKeyHex, 'hex');

    return encryptedValues.map(encVal => {
      const decrypted = this.decrypt(encVal);
      return newVault.encrypt(decrypted);
    });
  }
}
```

---

## 7. Query Cache (Redis)

```typescript
// services/api/src/lib/queryCache.ts

import Redis from 'ioredis';
import { QueryResult } from '../connectors/DataConnector';
import { logger } from './logger';

/**
 * Redis-backed query result cache.
 * Key format: query:{workspaceId}:{queryId}:{paramHash}
 * TTL: configurable per query (default 300s / 5 min)
 */
export class QueryCache {
  private redis: Redis;

  constructor(redis: Redis) {
    this.redis = redis;
  }

  private buildKey(workspaceId: string, queryId: string, params: unknown[]): string {
    const crypto = require('node:crypto');
    const paramHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(params))
      .digest('hex')
      .slice(0, 12);
    return `query:${workspaceId}:${queryId}:${paramHash}`;
  }

  async get(
    workspaceId: string,
    queryId: string,
    params: unknown[]
  ): Promise<QueryResult | null> {
    const key = this.buildKey(workspaceId, queryId, params);
    const cached = await this.redis.get(key);

    if (cached) {
      logger.debug({ key }, 'Query cache hit');
      return JSON.parse(cached);
    }

    return null;
  }

  async set(
    workspaceId: string,
    queryId: string,
    params: unknown[],
    result: QueryResult,
    ttlSeconds: number = 300
  ): Promise<void> {
    const key = this.buildKey(workspaceId, queryId, params);
    await this.redis.setex(key, ttlSeconds, JSON.stringify(result));
    logger.debug({ key, ttlSeconds }, 'Query result cached');
  }

  async invalidate(workspaceId: string, queryId: string): Promise<void> {
    const pattern = `query:${workspaceId}:${queryId}:*`;
    const keys = await this.redis.keys(pattern);
    if (keys.length > 0) {
      await this.redis.del(...keys);
      logger.info({ pattern, count: keys.length }, 'Query cache invalidated');
    }
  }
}
```

---

*DELIVERABLE 7 COMPLETE*

<notes>
**Assumptions:**
- Google Sheets access uses a Service Account (free, no OAuth consent screen needed for server-to-server)
- Credential encryption key is derived from a single env var (DECKFORGE_CREDENTIAL_KEY)
- Query cache uses Redis with SCAN/KEYS for invalidation (fine for low-volume self-hosted)

**Known limitations:**
- Google Sheets API has a quota of 300 requests per minute per project (free tier)
- PostgreSQL connector enforces READ ONLY transactions — no INSERT/UPDATE/DELETE
- Redis KEYS command is O(n) — replace with sorted sets for high-volume production

**Extensibility:**
- New connectors: implement DataConnector interface + register in CONNECTOR_REGISTRY
- Future candidates: MySQL, SQLite, CSV upload, REST API, MongoDB
</notes>

# Data Models — DeckForge

<thinking>
Data model design decisions:

1. **Prisma schema**: Need to cover all entities listed in the deliverable. Key design choices:
   - Use JSONB for CDM content (Postgres-native, queryable, no separate entity model for blocks)
   - Snapshot-based versioning (each version stores the complete CDM) — simpler than deltas for this use case
   - pgcrypto for encrypted credential storage
   - Soft deletes for documents and templates (recoverable)
   - Workspace-scoped everything for tenant isolation

2. **CDM JSON Schema**: The canonical document model is the heart of the system. Must be:
   - Hierarchical: Document → Sections → Slides → Blocks
   - Extensible: each block has a `type` discriminator and type-specific `data` field
   - Versioned: schema version in the document root for migrations
   - Self-contained: theme info embedded so exports need no DB access

3. **Versioning strategy**: Snapshots vs deltas
   - Snapshots: simple to implement, easy to restore, but higher storage
   - Deltas (JSON Patch): space-efficient, but complex to reconstruct any version
   - Decision: Snapshots for MVP (avg deck is ~50KB, 100 versions = 5MB — negligible for Postgres)
   - Migration plan for new block types: CDM version field + migration functions
</thinking>

---

## 1. Prisma Schema (`schema.prisma`)

```prisma
// prisma/schema.prisma
// DeckForge — Full PostgreSQL schema via Prisma ORM

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ─────────────────────────────────────────────
// WORKSPACES & USERS
// ─────────────────────────────────────────────

model Workspace {
  id        String   @id @default(uuid()) @db.Uuid
  name      String   @db.VarChar(255)
  slug      String   @unique @db.VarChar(100)
  settings  Json     @default("{}")    // workspace-level settings (default theme, etc.)
  createdAt DateTime @default(now()) @map("created_at")
  updatedAt DateTime @updatedAt @map("updated_at")

  // Relations
  memberships      Membership[]
  documents        Document[]
  templates        Template[]
  folders          Folder[]
  themes           Theme[]
  dataSources      DataSource[]
  workflowJobs     WorkflowJob[]
  auditLogs        AuditLog[]
  exportJobs       ExportJob[]
  shareLinks       ShareLink[]
  credentialsMeta  CredentialsMetadata[]

  @@map("workspaces")
}

model User {
  id             String   @id @default(uuid()) @db.Uuid
  email          String   @unique @db.VarChar(320)
  passwordHash   String   @map("password_hash") @db.VarChar(255)
  displayName    String   @map("display_name") @db.VarChar(255)
  avatarUrl      String?  @map("avatar_url") @db.VarChar(2048)
  isActive       Boolean  @default(true) @map("is_active")
  lastLoginAt    DateTime? @map("last_login_at")
  createdAt      DateTime @default(now()) @map("created_at")
  updatedAt      DateTime @updatedAt @map("updated_at")

  // Relations
  memberships     Membership[]
  documents       Document[]       @relation("DocumentCreator")
  documentEdits   Document[]       @relation("DocumentLastEditor")
  auditLogs       AuditLog[]
  refreshTokens   RefreshToken[]

  @@map("users")
}

model RefreshToken {
  id        String   @id @default(uuid()) @db.Uuid
  userId    String   @map("user_id") @db.Uuid
  tokenHash String   @map("token_hash") @db.VarChar(255)
  expiresAt DateTime @map("expires_at")
  revokedAt DateTime? @map("revoked_at")
  createdAt DateTime @default(now()) @map("created_at")

  // Relations
  user User @relation(fields: [userId], references: [id], onDelete: Cascade)

  @@index([userId])
  @@index([tokenHash])
  @@map("refresh_tokens")
}

enum Role {
  OWNER
  EDITOR
  VIEWER
  DATA_MANAGER
  WORKFLOW_MANAGER
}

model Membership {
  id          String   @id @default(uuid()) @db.Uuid
  userId      String   @map("user_id") @db.Uuid
  workspaceId String   @map("workspace_id") @db.Uuid
  role        Role     @default(VIEWER)
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  // Relations
  user      User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  workspace Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)

  @@unique([userId, workspaceId])
  @@index([workspaceId])
  @@map("memberships")
}

// ─────────────────────────────────────────────
// DOCUMENTS & VERSIONING
// ─────────────────────────────────────────────

model Document {
  id           String   @id @default(uuid()) @db.Uuid
  workspaceId  String   @map("workspace_id") @db.Uuid
  folderId     String?  @map("folder_id") @db.Uuid
  title        String   @db.VarChar(500)
  content      Json     // CDM JSONB — the canonical document model
  cdmVersion   String   @default("1.0.0") @map("cdm_version") @db.VarChar(20)
  currentVersion Int    @default(1) @map("current_version")
  isTemplate   Boolean  @default(false) @map("is_template")
  isDeleted    Boolean  @default(false) @map("is_deleted")
  deletedAt    DateTime? @map("deleted_at")
  createdById  String   @map("created_by_id") @db.Uuid
  lastEditedById String? @map("last_edited_by_id") @db.Uuid
  createdAt    DateTime @default(now()) @map("created_at")
  updatedAt    DateTime @updatedAt @map("updated_at")

  // Relations
  workspace    Workspace         @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  folder       Folder?           @relation(fields: [folderId], references: [id], onDelete: SetNull)
  createdBy    User              @relation("DocumentCreator", fields: [createdById], references: [id])
  lastEditedBy User?             @relation("DocumentLastEditor", fields: [lastEditedById], references: [id])
  versions     DocumentVersion[]
  exportJobs   ExportJob[]
  shareLinks   ShareLink[]

  @@index([workspaceId])
  @@index([workspaceId, isDeleted])
  @@index([folderId])
  @@map("documents")
}

model DocumentVersion {
  id         String   @id @default(uuid()) @db.Uuid
  documentId String   @map("document_id") @db.Uuid
  version    Int
  content    Json     // Full CDM snapshot at this version
  cdmVersion String   @map("cdm_version") @db.VarChar(20)
  changeNote String?  @map("change_note") @db.VarChar(1000)
  createdById String  @map("created_by_id") @db.Uuid
  createdAt  DateTime @default(now()) @map("created_at")

  // Relations
  document Document @relation(fields: [documentId], references: [id], onDelete: Cascade)

  @@unique([documentId, version])
  @@index([documentId])
  @@map("document_versions")
}

// ─────────────────────────────────────────────
// TEMPLATES & BINDINGS
// ─────────────────────────────────────────────

model Template {
  id          String   @id @default(uuid()) @db.Uuid
  workspaceId String   @map("workspace_id") @db.Uuid
  documentId  String?  @map("document_id") @db.Uuid
  name        String   @db.VarChar(255)
  description String?  @db.VarChar(2000)
  category    String?  @db.VarChar(100)
  thumbnail   String?  @db.VarChar(2048) // MinIO URL
  content     Json     // Template CDM with {{placeholder}} bindings
  isPublic    Boolean  @default(false) @map("is_public")
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  // Relations
  workspace Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  bindings  Binding[]

  @@index([workspaceId])
  @@index([category])
  @@map("templates")
}

model Binding {
  id           String   @id @default(uuid()) @db.Uuid
  templateId   String   @map("template_id") @db.Uuid
  queryId      String   @map("query_id") @db.Uuid
  placeholder  String   @db.VarChar(255)   // e.g., "{{region_name}}"
  columnName   String   @map("column_name") @db.VarChar(255) // Column in query result
  transform    String?  @db.VarChar(100)   // "uppercase", "currency", "percentage", etc.
  defaultValue String?  @map("default_value") @db.VarChar(1000)
  createdAt    DateTime @default(now()) @map("created_at")

  // Relations
  template Template @relation(fields: [templateId], references: [id], onDelete: Cascade)
  query    Query    @relation(fields: [queryId], references: [id], onDelete: Cascade)

  @@index([templateId])
  @@map("bindings")
}

// ─────────────────────────────────────────────
// FOLDERS
// ─────────────────────────────────────────────

model Folder {
  id          String   @id @default(uuid()) @db.Uuid
  workspaceId String   @map("workspace_id") @db.Uuid
  parentId    String?  @map("parent_id") @db.Uuid
  name        String   @db.VarChar(255)
  color       String?  @db.VarChar(7) // Hex color, e.g., "#3B82F6"
  sortOrder   Int      @default(0) @map("sort_order")
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  // Relations
  workspace Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  parent    Folder?    @relation("FolderTree", fields: [parentId], references: [id], onDelete: Cascade)
  children  Folder[]   @relation("FolderTree")
  documents Document[]

  @@index([workspaceId])
  @@index([parentId])
  @@map("folders")
}

// ─────────────────────────────────────────────
// THEMES
// ─────────────────────────────────────────────

model Theme {
  id          String   @id @default(uuid()) @db.Uuid
  workspaceId String   @map("workspace_id") @db.Uuid
  name        String   @db.VarChar(255)
  isDefault   Boolean  @default(false) @map("is_default")
  colors      Json     // { primary, secondary, accent, background, surface, text, ... }
  fonts       Json     // { heading: { family, weight, size }, body: { ... } }
  logoUrl     String?  @map("logo_url") @db.VarChar(2048)
  spacing     Json     @default("{}") // { slideMargin, blockGap, ... }
  createdAt   DateTime @default(now()) @map("created_at")
  updatedAt   DateTime @updatedAt @map("updated_at")

  // Relations
  workspace Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)

  @@index([workspaceId])
  @@map("themes")
}

// ─────────────────────────────────────────────
// DATA SOURCES & QUERIES
// ─────────────────────────────────────────────

enum DataSourceType {
  POSTGRESQL
  GOOGLE_SHEETS
}

model DataSource {
  id            String         @id @default(uuid()) @db.Uuid
  workspaceId   String         @map("workspace_id") @db.Uuid
  name          String         @db.VarChar(255)
  type          DataSourceType
  config        Json           // Non-sensitive config (host, port, database, spreadsheetId)
  isActive      Boolean        @default(true) @map("is_active")
  lastTestedAt  DateTime?      @map("last_tested_at")
  lastTestOk    Boolean?       @map("last_test_ok")
  createdAt     DateTime       @default(now()) @map("created_at")
  updatedAt     DateTime       @updatedAt @map("updated_at")

  // Relations
  workspace  Workspace            @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  credential CredentialsMetadata?
  queries    Query[]

  @@index([workspaceId])
  @@map("data_sources")
}

model CredentialsMetadata {
  id           String   @id @default(uuid()) @db.Uuid
  workspaceId  String   @map("workspace_id") @db.Uuid
  dataSourceId String   @unique @map("data_source_id") @db.Uuid
  keyName      String   @map("key_name") @db.VarChar(255) // env var name or vault path
  vaultBackend String   @default("env") @map("vault_backend") @db.VarChar(50) // "env" | "vault"
  encryptedPayload Bytes? @map("encrypted_payload") // pgcrypto-encrypted credential blob
  rotatedAt    DateTime? @map("rotated_at")
  createdAt    DateTime @default(now()) @map("created_at")
  updatedAt    DateTime @updatedAt @map("updated_at")

  // Relations
  workspace  Workspace  @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  dataSource DataSource @relation(fields: [dataSourceId], references: [id], onDelete: Cascade)

  @@index([workspaceId])
  @@map("credentials_metadata")
}

model Query {
  id           String   @id @default(uuid()) @db.Uuid
  dataSourceId String   @map("data_source_id") @db.Uuid
  name         String   @db.VarChar(255)
  queryText    String   @map("query_text") @db.Text  // SQL or sheet range (e.g., "Sheet1!A1:D100")
  parameters   Json     @default("[]")               // [{name, type, defaultValue}]
  cacheTtlSec  Int      @default(300) @map("cache_ttl_sec") // 5 min default
  createdAt    DateTime @default(now()) @map("created_at")
  updatedAt    DateTime @updatedAt @map("updated_at")

  // Relations
  dataSource DataSource @relation(fields: [dataSourceId], references: [id], onDelete: Cascade)
  bindings   Binding[]

  @@index([dataSourceId])
  @@map("queries")
}

// ─────────────────────────────────────────────
// WORKFLOWS
// ─────────────────────────────────────────────

enum WorkflowType {
  CRON
  TRIGGER
  MANUAL
}

enum JobStatus {
  PENDING
  QUEUED
  RUNNING
  COMPLETED
  FAILED
  CANCELLED
  DEAD_LETTER
}

model WorkflowJob {
  id           String       @id @default(uuid()) @db.Uuid
  workspaceId  String       @map("workspace_id") @db.Uuid
  name         String       @db.VarChar(255)
  type         WorkflowType
  templateId   String       @map("template_id") @db.Uuid
  dataSourceId String?      @map("data_source_id") @db.Uuid
  queryId      String?      @map("query_id") @db.Uuid
  cronExpr     String?      @map("cron_expr") @db.VarChar(100)     // "0 8 * * 1" = Mon 8AM
  triggerConfig Json?       @map("trigger_config")                  // Webhook/event config
  exportFormat String       @default("pptx") @map("export_format") @db.VarChar(10) // "pptx" | "pdf"
  deliveryConfig Json?      @map("delivery_config")                 // {emails, subject, body}
  isActive     Boolean      @default(true) @map("is_active")
  nextRunAt    DateTime?    @map("next_run_at")
  createdAt    DateTime     @default(now()) @map("created_at")
  updatedAt    DateTime     @updatedAt @map("updated_at")

  // Relations
  workspace Workspace     @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  runs      WorkflowRun[]

  @@index([workspaceId])
  @@index([nextRunAt])
  @@index([isActive, nextRunAt])
  @@map("workflow_jobs")
}

model WorkflowRun {
  id            String    @id @default(uuid()) @db.Uuid
  workflowJobId String    @map("workflow_job_id") @db.Uuid
  status        JobStatus @default(PENDING)
  totalJobs     Int       @default(0) @map("total_jobs")
  completedJobs Int       @default(0) @map("completed_jobs")
  failedJobs    Int       @default(0) @map("failed_jobs")
  error         String?   @db.Text
  metadata      Json      @default("{}") // Correlation IDs, timing, etc.
  startedAt     DateTime? @map("started_at")
  completedAt   DateTime? @map("completed_at")
  createdAt     DateTime  @default(now()) @map("created_at")

  // Relations
  workflowJob WorkflowJob @relation(fields: [workflowJobId], references: [id], onDelete: Cascade)

  @@index([workflowJobId])
  @@index([status])
  @@map("workflow_runs")
}

// ─────────────────────────────────────────────
// EXPORTS
// ─────────────────────────────────────────────

enum ExportFormat {
  PPTX
  PDF
}

enum ExportStatus {
  QUEUED
  PROCESSING
  COMPLETED
  FAILED
}

model ExportJob {
  id          String       @id @default(uuid()) @db.Uuid
  workspaceId String       @map("workspace_id") @db.Uuid
  documentId  String       @map("document_id") @db.Uuid
  format      ExportFormat
  status      ExportStatus @default(QUEUED)
  fileUrl     String?      @map("file_url") @db.VarChar(2048) // MinIO presigned URL
  fileKey     String?      @map("file_key") @db.VarChar(500)  // MinIO object key
  fileSizeBytes Int?       @map("file_size_bytes")
  error       String?      @db.Text
  correlationId String     @map("correlation_id") @db.VarChar(36)
  startedAt   DateTime?    @map("started_at")
  completedAt DateTime?    @map("completed_at")
  createdAt   DateTime     @default(now()) @map("created_at")

  // Relations
  workspace Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  document  Document  @relation(fields: [documentId], references: [id], onDelete: Cascade)

  @@index([workspaceId])
  @@index([documentId])
  @@index([status])
  @@map("export_jobs")
}

// ─────────────────────────────────────────────
// SHARE LINKS
// ─────────────────────────────────────────────

model ShareLink {
  id          String    @id @default(uuid()) @db.Uuid
  workspaceId String    @map("workspace_id") @db.Uuid
  documentId  String    @map("document_id") @db.Uuid
  token       String    @unique @db.VarChar(64) // Random URL-safe token
  password    String?   @db.VarChar(255) // bcrypt hash if password-protected
  allowDownload Boolean @default(false) @map("allow_download")
  expiresAt   DateTime? @map("expires_at")
  viewCount   Int       @default(0) @map("view_count")
  isActive    Boolean   @default(true) @map("is_active")
  createdAt   DateTime  @default(now()) @map("created_at")

  // Relations
  workspace Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  document  Document  @relation(fields: [documentId], references: [id], onDelete: Cascade)

  @@index([token])
  @@index([documentId])
  @@map("share_links")
}

// ─────────────────────────────────────────────
// AUDIT LOGS
// ─────────────────────────────────────────────

model AuditLog {
  id            String   @id @default(uuid()) @db.Uuid
  workspaceId   String   @map("workspace_id") @db.Uuid
  userId        String?  @map("user_id") @db.Uuid // Null for system-generated events
  action        String   @db.VarChar(100) // e.g., "document.created", "export.completed"
  resourceType  String   @map("resource_type") @db.VarChar(50) // "document", "template", etc.
  resourceId    String   @map("resource_id") @db.Uuid
  metadata      Json     @default("{}") // Action-specific details
  ipAddress     String?  @map("ip_address") @db.VarChar(45)
  userAgent     String?  @map("user_agent") @db.VarChar(500)
  correlationId String?  @map("correlation_id") @db.VarChar(36)
  createdAt     DateTime @default(now()) @map("created_at")

  // Relations
  workspace Workspace @relation(fields: [workspaceId], references: [id], onDelete: Cascade)
  user      User?     @relation(fields: [userId], references: [id], onDelete: SetNull)

  // No updatedAt — audit logs are immutable
  @@index([workspaceId, createdAt])
  @@index([workspaceId, action])
  @@index([resourceType, resourceId])
  @@index([userId])
  @@map("audit_logs")
}
```

---

## 2. CDM JSON Schema (JSON Schema draft-07)

```json
{
  "$schema": "http://json-schema.org/draft-07/schema#",
  "$id": "https://deckforge.local/schemas/cdm/v1.0.0",
  "title": "DeckForge Canonical Document Model",
  "description": "The canonical internal representation of a presentation document. This is the source of truth — NOT PPTX.",
  "type": "object",
  "required": ["id", "cdmVersion", "title", "theme", "sections", "metadata"],
  "additionalProperties": false,
  "properties": {
    "id": {
      "type": "string",
      "format": "uuid",
      "description": "Unique document identifier"
    },
    "cdmVersion": {
      "type": "string",
      "pattern": "^\\d+\\.\\d+\\.\\d+$",
      "description": "CDM schema version for migration compatibility",
      "examples": ["1.0.0"]
    },
    "title": {
      "type": "string",
      "minLength": 1,
      "maxLength": 500,
      "description": "Document title"
    },
    "subtitle": {
      "type": ["string", "null"],
      "maxLength": 1000,
      "description": "Optional document subtitle"
    },
    "theme": {
      "$ref": "#/definitions/Theme"
    },
    "sections": {
      "type": "array",
      "items": {
        "$ref": "#/definitions/Section"
      },
      "minItems": 1,
      "description": "Ordered list of sections (each containing slides)"
    },
    "metadata": {
      "$ref": "#/definitions/DocumentMetadata"
    }
  },

  "definitions": {
    "DocumentMetadata": {
      "type": "object",
      "required": ["createdAt", "updatedAt"],
      "additionalProperties": false,
      "properties": {
        "createdAt": { "type": "string", "format": "date-time" },
        "updatedAt": { "type": "string", "format": "date-time" },
        "author": { "type": ["string", "null"] },
        "language": { "type": "string", "default": "en", "pattern": "^[a-z]{2}(-[A-Z]{2})?$" },
        "tags": { "type": "array", "items": { "type": "string" }, "default": [] },
        "generationPrompt": {
          "type": ["string", "null"],
          "description": "Original AI prompt used to generate this document, if any"
        }
      }
    },

    "Theme": {
      "type": "object",
      "required": ["colors", "fonts"],
      "additionalProperties": false,
      "properties": {
        "id": { "type": ["string", "null"], "format": "uuid" },
        "name": { "type": "string", "default": "Default" },
        "colors": {
          "type": "object",
          "required": ["primary", "secondary", "background", "surface", "text"],
          "additionalProperties": false,
          "properties": {
            "primary": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
            "secondary": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
            "accent": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "default": "#F59E0B" },
            "background": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
            "surface": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
            "text": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
            "textSecondary": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "default": "#6B7280" },
            "success": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "default": "#10B981" },
            "warning": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "default": "#F59E0B" },
            "error": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$", "default": "#EF4444" }
          }
        },
        "fonts": {
          "type": "object",
          "required": ["heading", "body"],
          "additionalProperties": false,
          "properties": {
            "heading": { "$ref": "#/definitions/FontSpec" },
            "body": { "$ref": "#/definitions/FontSpec" }
          }
        },
        "logoUrl": { "type": ["string", "null"], "format": "uri" },
        "spacing": {
          "type": "object",
          "properties": {
            "slideMarginInches": { "type": "number", "default": 0.5 },
            "blockGapInches": { "type": "number", "default": 0.25 }
          }
        }
      }
    },

    "FontSpec": {
      "type": "object",
      "required": ["family"],
      "additionalProperties": false,
      "properties": {
        "family": { "type": "string", "examples": ["Inter", "Roboto", "Arial"] },
        "weight": { "type": "integer", "minimum": 100, "maximum": 900, "default": 400 },
        "sizePoints": { "type": "number", "minimum": 6, "maximum": 144, "default": 14 }
      }
    },

    "Section": {
      "type": "object",
      "required": ["id", "title", "slides"],
      "additionalProperties": false,
      "properties": {
        "id": { "type": "string", "format": "uuid" },
        "title": { "type": "string", "minLength": 1, "maxLength": 255 },
        "sortOrder": { "type": "integer", "minimum": 0 },
        "slides": {
          "type": "array",
          "items": { "$ref": "#/definitions/Slide" },
          "minItems": 1
        }
      }
    },

    "Slide": {
      "type": "object",
      "required": ["id", "layout", "blocks"],
      "additionalProperties": false,
      "properties": {
        "id": { "type": "string", "format": "uuid" },
        "layout": {
          "type": "string",
          "enum": [
            "title",
            "titleAndContent",
            "twoColumn",
            "threeColumn",
            "sectionHeader",
            "blank",
            "imageFullBleed",
            "kpiDashboard",
            "comparison",
            "quote"
          ],
          "description": "Layout template controlling block positioning"
        },
        "sortOrder": { "type": "integer", "minimum": 0 },
        "blocks": {
          "type": "array",
          "items": { "$ref": "#/definitions/Block" }
        },
        "speakerNotes": {
          "type": ["string", "null"],
          "maxLength": 5000,
          "description": "Speaker notes for this slide"
        },
        "transition": {
          "type": "string",
          "enum": ["none", "fade", "slide", "zoom"],
          "default": "none"
        },
        "backgroundColor": {
          "type": ["string", "null"],
          "pattern": "^#[0-9a-fA-F]{6}$",
          "description": "Override slide background color"
        }
      }
    },

    "Block": {
      "type": "object",
      "required": ["id", "type", "data"],
      "additionalProperties": false,
      "properties": {
        "id": { "type": "string", "format": "uuid" },
        "type": {
          "type": "string",
          "enum": ["text", "bullets", "table", "kpi", "chartSpec", "image", "callout", "embed", "speakerNotes"]
        },
        "position": {
          "$ref": "#/definitions/Position",
          "description": "Explicit position override; if null, layout engine determines position"
        },
        "sortOrder": { "type": "integer", "minimum": 0, "default": 0 },
        "data": {
          "description": "Block-type-specific data; schema determined by the 'type' field",
          "oneOf": [
            { "$ref": "#/definitions/TextBlockData" },
            { "$ref": "#/definitions/BulletsBlockData" },
            { "$ref": "#/definitions/TableBlockData" },
            { "$ref": "#/definitions/KpiBlockData" },
            { "$ref": "#/definitions/ChartSpecBlockData" },
            { "$ref": "#/definitions/ImageBlockData" },
            { "$ref": "#/definitions/CalloutBlockData" },
            { "$ref": "#/definitions/EmbedBlockData" },
            { "$ref": "#/definitions/SpeakerNotesBlockData" }
          ]
        }
      }
    },

    "Position": {
      "type": "object",
      "required": ["x", "y", "width", "height"],
      "additionalProperties": false,
      "properties": {
        "x": { "type": "number", "description": "X offset in inches from slide left" },
        "y": { "type": "number", "description": "Y offset in inches from slide top" },
        "width": { "type": "number", "description": "Width in inches" },
        "height": { "type": "number", "description": "Height in inches" }
      }
    },

    "TextBlockData": {
      "type": "object",
      "required": ["content"],
      "additionalProperties": false,
      "properties": {
        "content": { "type": "string", "maxLength": 10000 },
        "level": {
          "type": "string",
          "enum": ["h1", "h2", "h3", "body", "caption"],
          "default": "body"
        },
        "align": {
          "type": "string",
          "enum": ["left", "center", "right"],
          "default": "left"
        },
        "bold": { "type": "boolean", "default": false },
        "italic": { "type": "boolean", "default": false },
        "color": { "type": ["string", "null"], "pattern": "^#[0-9a-fA-F]{6}$" }
      }
    },

    "BulletsBlockData": {
      "type": "object",
      "required": ["items"],
      "additionalProperties": false,
      "properties": {
        "items": {
          "type": "array",
          "items": { "$ref": "#/definitions/BulletItem" },
          "minItems": 1,
          "maxItems": 20
        },
        "style": {
          "type": "string",
          "enum": ["disc", "decimal", "check", "arrow", "dash"],
          "default": "disc"
        }
      }
    },

    "BulletItem": {
      "type": "object",
      "required": ["text"],
      "additionalProperties": false,
      "properties": {
        "text": { "type": "string", "maxLength": 1000 },
        "level": { "type": "integer", "minimum": 0, "maximum": 3, "default": 0 },
        "bold": { "type": "boolean", "default": false }
      }
    },

    "TableBlockData": {
      "type": "object",
      "required": ["headers", "rows"],
      "additionalProperties": false,
      "properties": {
        "headers": {
          "type": "array",
          "items": { "type": "string" },
          "minItems": 1,
          "maxItems": 10
        },
        "rows": {
          "type": "array",
          "items": {
            "type": "array",
            "items": { "type": "string" }
          },
          "maxItems": 50
        },
        "headerStyle": {
          "type": "object",
          "properties": {
            "backgroundColor": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
            "textColor": { "type": "string", "pattern": "^#[0-9a-fA-F]{6}$" },
            "bold": { "type": "boolean", "default": true }
          }
        },
        "stripeRows": { "type": "boolean", "default": true }
      }
    },

    "KpiBlockData": {
      "type": "object",
      "required": ["value", "label"],
      "additionalProperties": false,
      "properties": {
        "value": { "type": "string", "maxLength": 50, "description": "Formatted value, e.g., '$1.2M'" },
        "label": { "type": "string", "maxLength": 100, "description": "KPI label, e.g., 'Total Revenue'" },
        "change": { "type": ["string", "null"], "maxLength": 50, "description": "Change indicator, e.g., '+12%'" },
        "changeDirection": {
          "type": "string",
          "enum": ["up", "down", "flat", "none"],
          "default": "none"
        },
        "icon": { "type": ["string", "null"], "description": "Optional icon name" }
      }
    },

    "ChartSpecBlockData": {
      "type": "object",
      "required": ["chartType", "data"],
      "additionalProperties": false,
      "properties": {
        "chartType": {
          "type": "string",
          "enum": ["bar", "line", "pie", "doughnut", "horizontalBar", "scatter", "area"]
        },
        "title": { "type": ["string", "null"], "maxLength": 200 },
        "data": {
          "type": "object",
          "required": ["labels", "datasets"],
          "properties": {
            "labels": {
              "type": "array",
              "items": { "type": "string" }
            },
            "datasets": {
              "type": "array",
              "items": {
                "type": "object",
                "required": ["label", "values"],
                "properties": {
                  "label": { "type": "string" },
                  "values": { "type": "array", "items": { "type": "number" } },
                  "color": { "type": ["string", "null"], "pattern": "^#[0-9a-fA-F]{6}$" }
                }
              }
            }
          }
        },
        "queryBinding": {
          "type": ["string", "null"],
          "format": "uuid",
          "description": "ID of the query this chart is bound to (for data-driven charts)"
        },
        "options": {
          "type": "object",
          "properties": {
            "showLegend": { "type": "boolean", "default": true },
            "showGrid": { "type": "boolean", "default": true },
            "stacked": { "type": "boolean", "default": false }
          }
        }
      }
    },

    "ImageBlockData": {
      "type": "object",
      "required": ["src"],
      "additionalProperties": false,
      "properties": {
        "src": { "type": "string", "format": "uri", "description": "Image URL (MinIO or external)" },
        "alt": { "type": "string", "maxLength": 500, "default": "" },
        "fit": {
          "type": "string",
          "enum": ["contain", "cover", "fill", "none"],
          "default": "contain"
        },
        "caption": { "type": ["string", "null"], "maxLength": 500 }
      }
    },

    "CalloutBlockData": {
      "type": "object",
      "required": ["content", "variant"],
      "additionalProperties": false,
      "properties": {
        "content": { "type": "string", "maxLength": 2000 },
        "variant": {
          "type": "string",
          "enum": ["info", "success", "warning", "error", "highlight"],
          "default": "info"
        },
        "title": { "type": ["string", "null"], "maxLength": 200 },
        "icon": { "type": ["string", "null"] }
      }
    },

    "EmbedBlockData": {
      "type": "object",
      "required": ["embedType", "url"],
      "additionalProperties": false,
      "properties": {
        "embedType": {
          "type": "string",
          "enum": ["iframe", "video", "loom", "figma"],
          "description": "Type of embedded content"
        },
        "url": { "type": "string", "format": "uri" },
        "aspectRatio": { "type": "string", "default": "16:9" },
        "fallbackImageUrl": { "type": ["string", "null"], "format": "uri" }
      }
    },

    "SpeakerNotesBlockData": {
      "type": "object",
      "required": ["content"],
      "additionalProperties": false,
      "properties": {
        "content": { "type": "string", "maxLength": 5000 },
        "cues": {
          "type": "array",
          "items": { "type": "string" },
          "description": "Timing cues or key talking points"
        }
      }
    }
  }
}
```

---

## 3. Complete CDM Example Instance (3-Slide Deck)

```json
{
  "id": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "cdmVersion": "1.0.0",
  "title": "Q4 2025 Revenue Performance",
  "subtitle": "Regional Breakdown & Growth Analysis",
  "theme": {
    "id": null,
    "name": "Corporate Blue",
    "colors": {
      "primary": "#2563EB",
      "secondary": "#1E40AF",
      "accent": "#F59E0B",
      "background": "#FFFFFF",
      "surface": "#F8FAFC",
      "text": "#0F172A",
      "textSecondary": "#64748B",
      "success": "#10B981",
      "warning": "#F59E0B",
      "error": "#EF4444"
    },
    "fonts": {
      "heading": {
        "family": "Inter",
        "weight": 700,
        "sizePoints": 28
      },
      "body": {
        "family": "Inter",
        "weight": 400,
        "sizePoints": 14
      }
    },
    "logoUrl": null,
    "spacing": {
      "slideMarginInches": 0.5,
      "blockGapInches": 0.25
    }
  },
  "sections": [
    {
      "id": "sec-001",
      "title": "Introduction",
      "sortOrder": 0,
      "slides": [
        {
          "id": "slide-001",
          "layout": "title",
          "sortOrder": 0,
          "blocks": [
            {
              "id": "block-001",
              "type": "text",
              "sortOrder": 0,
              "position": null,
              "data": {
                "content": "Q4 2025 Revenue Performance",
                "level": "h1",
                "align": "center",
                "bold": true,
                "italic": false,
                "color": null
              }
            },
            {
              "id": "block-002",
              "type": "text",
              "sortOrder": 1,
              "position": null,
              "data": {
                "content": "Regional Breakdown & Growth Analysis",
                "level": "h2",
                "align": "center",
                "bold": false,
                "italic": false,
                "color": "#64748B"
              }
            },
            {
              "id": "block-003",
              "type": "text",
              "sortOrder": 2,
              "position": null,
              "data": {
                "content": "Prepared by Revenue Operations | January 2026",
                "level": "caption",
                "align": "center",
                "bold": false,
                "italic": true,
                "color": "#94A3B8"
              }
            }
          ],
          "speakerNotes": "Welcome everyone. Today we'll review Q4 performance across all regions.",
          "transition": "fade",
          "backgroundColor": null
        }
      ]
    },
    {
      "id": "sec-002",
      "title": "Key Metrics",
      "sortOrder": 1,
      "slides": [
        {
          "id": "slide-002",
          "layout": "kpiDashboard",
          "sortOrder": 1,
          "blocks": [
            {
              "id": "block-004",
              "type": "text",
              "sortOrder": 0,
              "position": null,
              "data": {
                "content": "Key Performance Indicators",
                "level": "h2",
                "align": "left",
                "bold": true,
                "italic": false,
                "color": null
              }
            },
            {
              "id": "block-005",
              "type": "kpi",
              "sortOrder": 1,
              "position": { "x": 0.5, "y": 2.0, "width": 2.5, "height": 1.5 },
              "data": {
                "value": "$4.2M",
                "label": "Total Revenue",
                "change": "+18%",
                "changeDirection": "up",
                "icon": null
              }
            },
            {
              "id": "block-006",
              "type": "kpi",
              "sortOrder": 2,
              "position": { "x": 3.5, "y": 2.0, "width": 2.5, "height": 1.5 },
              "data": {
                "value": "1,847",
                "label": "New Customers",
                "change": "+7%",
                "changeDirection": "up",
                "icon": null
              }
            },
            {
              "id": "block-007",
              "type": "kpi",
              "sortOrder": 3,
              "position": { "x": 6.5, "y": 2.0, "width": 2.5, "height": 1.5 },
              "data": {
                "value": "92%",
                "label": "Retention Rate",
                "change": "-2%",
                "changeDirection": "down",
                "icon": null
              }
            },
            {
              "id": "block-008",
              "type": "callout",
              "sortOrder": 4,
              "position": null,
              "data": {
                "content": "Revenue exceeded target by 12%. New customer acquisition was strong in APAC (+24%) while EMEA showed slower growth (+3%).",
                "variant": "success",
                "title": "Highlight",
                "icon": null
              }
            }
          ],
          "speakerNotes": "Focus on the 18% revenue growth. Call out the APAC outperformance.",
          "transition": "slide",
          "backgroundColor": null
        }
      ]
    },
    {
      "id": "sec-003",
      "title": "Regional Breakdown",
      "sortOrder": 2,
      "slides": [
        {
          "id": "slide-003",
          "layout": "twoColumn",
          "sortOrder": 2,
          "blocks": [
            {
              "id": "block-009",
              "type": "text",
              "sortOrder": 0,
              "position": null,
              "data": {
                "content": "Regional Revenue Breakdown",
                "level": "h2",
                "align": "left",
                "bold": true,
                "italic": false,
                "color": null
              }
            },
            {
              "id": "block-010",
              "type": "chartSpec",
              "sortOrder": 1,
              "position": null,
              "data": {
                "chartType": "bar",
                "title": "Revenue by Region (Q4 2025)",
                "data": {
                  "labels": ["North America", "EMEA", "APAC", "LATAM"],
                  "datasets": [
                    {
                      "label": "Q4 2025",
                      "values": [1800000, 1200000, 850000, 350000],
                      "color": "#2563EB"
                    },
                    {
                      "label": "Q4 2024",
                      "values": [1500000, 1165000, 685000, 310000],
                      "color": "#93C5FD"
                    }
                  ]
                },
                "queryBinding": null,
                "options": {
                  "showLegend": true,
                  "showGrid": true,
                  "stacked": false
                }
              }
            },
            {
              "id": "block-011",
              "type": "table",
              "sortOrder": 2,
              "position": null,
              "data": {
                "headers": ["Region", "Q4 Revenue", "YoY Growth", "Target"],
                "rows": [
                  ["North America", "$1.8M", "+20%", "$1.7M ✓"],
                  ["EMEA", "$1.2M", "+3%", "$1.3M ✗"],
                  ["APAC", "$850K", "+24%", "$750K ✓"],
                  ["LATAM", "$350K", "+13%", "$320K ✓"]
                ],
                "headerStyle": {
                  "backgroundColor": "#2563EB",
                  "textColor": "#FFFFFF",
                  "bold": true
                },
                "stripeRows": true
              }
            },
            {
              "id": "block-012",
              "type": "bullets",
              "sortOrder": 3,
              "position": null,
              "data": {
                "items": [
                  { "text": "APAC led growth at +24%, driven by Japan and Australia expansion", "level": 0, "bold": false },
                  { "text": "EMEA underperformed target by $100K — UK market headwinds", "level": 0, "bold": false },
                  { "text": "Action item: Increase EMEA marketing spend in Q1", "level": 1, "bold": true },
                  { "text": "LATAM showing consistent improvement quarter-over-quarter", "level": 0, "bold": false }
                ],
                "style": "arrow"
              }
            }
          ],
          "speakerNotes": "Walk through each region. Emphasize APAC success story. Acknowledge EMEA miss and proposed action plan.",
          "transition": "slide",
          "backgroundColor": null
        }
      ]
    }
  ],
  "metadata": {
    "createdAt": "2026-01-15T10:30:00Z",
    "updatedAt": "2026-01-15T14:22:00Z",
    "author": "RevOps Team",
    "language": "en",
    "tags": ["quarterly-review", "revenue", "performance"],
    "generationPrompt": "Create a Q4 2025 revenue performance deck with KPIs, regional breakdown chart, and summary bullets"
  }
}
```

---

## 4. Versioning Strategy

### Snapshot-Based Versioning (Chosen Approach)

| Criteria | Snapshot | Delta (JSON Patch) |
|----------|----------|--------------------|
| **Storage cost** | Higher (~50KB per version × N versions) | Lower (only diffs stored) |
| **Restore speed** | O(1) — direct JSON read | O(N) — replay all patches from base |
| **Implementation complexity** | Simple — store/retrieve full JSONB | Complex — patch generation, application, conflict detection |
| **Debugging** | Easy — each version is self-contained and inspectable | Hard — must reconstruct to see any version |
| **Query capability** | Full JSONB queries on any version | Requires reconstruction before querying |
| **Concurrent edits** | Simple — last-write-wins or optimistic locking | Complex — patch merging, conflict resolution |

**Decision: Snapshots.**

**Rationale:**
1. Average deck CDM is ~50 KB. Even with 100 versions, that's 5 MB per document — trivial for PostgreSQL.
2. Restore and export operations need the full CDM; reconstructing from deltas adds latency to every export.
3. For V2 real-time collaboration (Yjs/CRDT), the collaboration layer handles its own operational transforms. The versioning layer only needs to periodically snapshot the CRDT state. Snapshots align naturally with this model.
4. Snapshot storage can be garbage-collected (keep last N versions, archive older ones to MinIO as compressed JSON) if storage becomes a concern.

### How Versions Are Created

```
Document updated (via API or AI edit)
    │
    ├── 1. Validate new CDM against Zod schema
    │
    ├── 2. INSERT INTO document_versions (content = full new CDM snapshot)
    │
    ├── 3. UPDATE documents SET content = new CDM, current_version += 1
    │
    └── 4. Optimistic locking: WHERE current_version = expected_version
            If conflict → return 409 Conflict, client must refetch & retry
```

### Migration Plan: Adding a New Block Type

Adding a new block type (e.g., `timeline`) to existing CDM documents:

#### Step 1: Update CDM Schema Version

```
CDM Version: 1.0.0 → 1.1.0
```

Minor version bump because adding a new block type is backwards-compatible: existing documents don't contain `timeline` blocks and don't need to change.

#### Step 2: Add to Zod Schema

```typescript
// packages/cdm/src/schema.ts

// Add to the BlockType enum
export const BlockTypeEnum = z.enum([
  'text', 'bullets', 'table', 'kpi', 'chartSpec', 
  'image', 'callout', 'embed', 'speakerNotes',
  'timeline'  // NEW
]);

// Add the new block data schema
export const TimelineBlockDataSchema = z.object({
  items: z.array(z.object({
    date: z.string(),
    title: z.string(),
    description: z.string().optional(),
    icon: z.string().optional(),
  })).min(2).max(20),
  orientation: z.enum(['horizontal', 'vertical']).default('horizontal'),
});

// Add to the Block discriminated union
export const BlockDataSchema = z.discriminatedUnion('type', [
  // ... existing block schemas ...
  z.object({ type: z.literal('timeline'), data: TimelineBlockDataSchema }),
]);
```

#### Step 3: Write Migration Function

```typescript
// packages/cdm/src/migrate.ts

export function migrateCDM(doc: unknown, fromVersion: string, toVersion: string): CDMDocument {
  const migrations: Record<string, (doc: any) => any> = {
    '1.0.0→1.1.0': (doc) => {
      // No changes needed on existing documents — timeline is additive.
      // Just bump the version number.
      return { ...doc, cdmVersion: '1.1.0' };
    },
  };

  let current = doc;
  let currentVersion = fromVersion;

  while (currentVersion !== toVersion) {
    const key = `${currentVersion}→${toVersion}`;
    const migrator = migrations[key];
    if (!migrator) throw new Error(`No migration path: ${key}`);
    current = migrator(current);
    currentVersion = toVersion;
  }

  return current as CDMDocument;
}
```

#### Step 4: Lazy Migration Strategy

Documents are NOT batch-migrated. Instead:

1. **On read**: Check `cdmVersion`. If older than current, run `migrateCDM()` in-memory before returning to client.
2. **On write**: Always write with the current schema version. The migration runs as part of the save pipeline.
3. **On export**: Ensure the export pipeline handles the latest schema version. Old block types remain supported.

This approach means:
- Zero downtime for schema upgrades
- No batch migration jobs needed
- Old versions remain readable forever via the migration chain
- The Zod schema is always the source of truth for the current version

#### Breaking Change Protocol (Major Version Bump)

If a future change is **breaking** (e.g., renaming `bullets` to `list`, changing the structure of `ChartSpecBlockData`):

1. Bump CDM version to `2.0.0`
2. Write an explicit migration function that transforms old data to new shape
3. Add a `MigrationRequired` flag to the API response when serving old-version documents
4. The migration function must be **idempotent** and **deterministic** (same input → same output)
5. Optionally run a background job to batch-migrate all documents (but lazy migration still works as a fallback)

---

*DELIVERABLE 3 COMPLETE*

<notes>
**Assumptions made:**
- UUID primary keys everywhere for cross-service compatibility and URL safety
- JSONB for CDM storage in Postgres, leveraging native JSON query operators for future analytics
- Snapshot versioning is appropriate given the typical deck size (~50KB)
- Soft deletes for documents only; other entities use hard deletes
- Credentials use pgcrypto encrypted blobs with a key reference (env var name or Vault path)

**Known limitations of free tools:**
- Prisma doesn't natively support pgcrypto `pgp_sym_encrypt`/`pgp_sym_decrypt` — these must be called via raw SQL (`$queryRaw`)
- Prisma's JSONB filtering is limited; complex CDM queries may need raw SQL
- JSON Schema draft-07 `oneOf` for block data discriminated unions can be verbose; Zod schema will be the primary validation tool at runtime

**Production changes:**
- Add read replicas for Postgres to separate read-heavy version history queries from write operations
- Implement a version retention policy (e.g., keep 50 most recent versions, archive older to MinIO)
- Consider partitioning audit_logs by month for large-scale deployments
- Add GIN indexes on JSONB content columns if search-within-deck becomes a feature
</notes>

# Collaboration Design (V2) — DeckForge

> **Scope note**: This is a V2 feature. The MVP/V1 supports single-user editing only.
> This document designs the collaboration layer to be added post-launch.

---

## 1. Real-Time Collaboration Architecture

```
Architecture:

  ┌──────────┐     WebSocket      ┌──────────────────┐
  │ Browser A│◄──────────────────►│                  │
  └──────────┘                    │   Fastify API    │
  ┌──────────┐     WebSocket      │  (WebSocket Hub) │     ┌─────────┐
  │ Browser B│◄──────────────────►│                  │────►│  Redis   │
  └──────────┘                    │  Yjs + y-websocket│    │  PubSub  │
  ┌──────────┐     WebSocket      │                  │     └─────────┘
  │ Browser C│◄──────────────────►│                  │
  └──────────┘                    └──────────────────┘
                                        │
                                        ▼
                                  ┌──────────┐
                                  │ Postgres │  (snapshot persistence)
                                  └──────────┘

  CRDT Strategy:
  - Yjs (open-source CRDT library) for conflict-free real-time editing
  - y-websocket for WebSocket transport
  - Redis PubSub for multi-instance awareness broadcasting
  - Periodic snapshots to Postgres (every 30s or on disconnect)
```

---

## 2. Yjs Integration

```typescript
// services/api/src/collaboration/YjsProvider.ts

import * as Y from 'yjs';
import { WebSocket } from 'ws';
import { setupWSConnection } from 'y-websocket/bin/utils';
import { PrismaClient } from '@prisma/client';
import { logger } from '../lib/logger';

/**
 * Maps CDM documents to Yjs documents for real-time collaboration.
 *
 * CDM blocks are represented as Y.Map entries inside a Y.Array (slides).
 * Each block's `data` field is a Y.Map for granular concurrent editing.
 *
 * Document structure in Yjs:
 *   Y.Doc
 *     ├── title: Y.Text
 *     ├── sections: Y.Array<Y.Map>
 *     │     └── slides: Y.Array<Y.Map>
 *     │           ├── id: string
 *     │           ├── layout: string
 *     │           ├── blocks: Y.Array<Y.Map>
 *     │           │     ├── id: string
 *     │           │     ├── type: string
 *     │           │     └── data: Y.Map (block-specific)
 *     │           └── speakerNotes: Y.Text
 *     └── awareness: (cursor positions, user presence)
 */

interface CollaborationRoom {
  doc: Y.Doc;
  connections: Set<WebSocket>;
  lastPersisted: Date;
  dirty: boolean;
}

export class CollaborationManager {
  private rooms = new Map<string, CollaborationRoom>();
  private persistInterval: NodeJS.Timeout | null = null;

  constructor(private prisma: PrismaClient) {}

  start(): void {
    // Persist dirty documents every 30 seconds
    this.persistInterval = setInterval(() => this.persistDirtyDocs(), 30000);
    logger.info('Collaboration manager started');
  }

  stop(): void {
    if (this.persistInterval) {
      clearInterval(this.persistInterval);
    }
    // Persist all dirty docs before shutdown
    this.persistDirtyDocs();
  }

  /**
   * Handle a new WebSocket connection for a document.
   */
  async handleConnection(ws: WebSocket, documentId: string, userId: string): Promise<void> {
    let room = this.rooms.get(documentId);

    if (!room) {
      // Load document from DB and create Yjs doc
      const doc = await this.loadDocument(documentId);
      room = {
        doc,
        connections: new Set(),
        lastPersisted: new Date(),
        dirty: false,
      };
      this.rooms.set(documentId, room);
    }

    room.connections.add(ws);

    // Set up y-websocket connection
    setupWSConnection(ws as any, null as any, {
      docName: documentId,
      gc: true,
    });

    // Track changes
    room.doc.on('update', () => {
      room!.dirty = true;
    });

    // Handle disconnect
    ws.on('close', () => {
      room!.connections.delete(ws);
      if (room!.connections.size === 0) {
        // Last user left — persist and clean up after 60s
        setTimeout(() => {
          if (room!.connections.size === 0) {
            this.persistAndCleanup(documentId);
          }
        }, 60000);
      }
    });

    logger.info({ documentId, userId, connections: room.connections.size }, 'User joined collaboration');
  }

  /**
   * Load a CDM document from Postgres and convert to a Yjs document.
   */
  private async loadDocument(documentId: string): Promise<Y.Doc> {
    const dbDoc = await this.prisma.document.findUniqueOrThrow({
      where: { id: documentId },
    });

    const doc = new Y.Doc();
    const cdm = dbDoc.content as any;

    // Populate Yjs structures from CDM
    const title = doc.getText('title');
    title.insert(0, cdm.title || '');

    const sections = doc.getArray('sections');
    for (const section of cdm.sections || []) {
      const ySection = new Y.Map();
      ySection.set('id', section.id);
      ySection.set('title', section.title);
      ySection.set('sortOrder', section.sortOrder);

      const ySlides = new Y.Array();
      for (const slide of section.slides || []) {
        const ySlide = new Y.Map();
        ySlide.set('id', slide.id);
        ySlide.set('layout', slide.layout);
        ySlide.set('sortOrder', slide.sortOrder);
        ySlide.set('transition', slide.transition || 'none');

        const yBlocks = new Y.Array();
        for (const block of slide.blocks || []) {
          const yBlock = new Y.Map();
          yBlock.set('id', block.id);
          yBlock.set('type', block.type);
          yBlock.set('sortOrder', block.sortOrder);

          const yData = new Y.Map();
          for (const [key, value] of Object.entries(block.data || {})) {
            yData.set(key, value);
          }
          yBlock.set('data', yData);
          yBlocks.push([yBlock]);
        }
        ySlide.set('blocks', yBlocks);

        if (slide.speakerNotes) {
          const yNotes = new Y.Text();
          yNotes.insert(0, slide.speakerNotes);
          ySlide.set('speakerNotes', yNotes);
        }

        ySlides.push([ySlide]);
      }
      ySection.set('slides', ySlides);
      sections.push([ySection]);
    }

    return doc;
  }

  private async persistDirtyDocs(): Promise<void> {
    for (const [documentId, room] of this.rooms) {
      if (room.dirty) {
        await this.persistDocument(documentId, room);
        room.dirty = false;
        room.lastPersisted = new Date();
      }
    }
  }

  private async persistDocument(documentId: string, room: CollaborationRoom): Promise<void> {
    const cdm = this.yjsDocToCDM(room.doc);

    await this.prisma.document.update({
      where: { id: documentId },
      data: {
        content: cdm,
        currentVersion: { increment: 1 },
        updatedAt: new Date(),
      },
    });

    logger.debug({ documentId }, 'Collaboration document persisted');
  }

  private async persistAndCleanup(documentId: string): Promise<void> {
    const room = this.rooms.get(documentId);
    if (room && room.dirty) {
      await this.persistDocument(documentId, room);
    }
    this.rooms.delete(documentId);
    logger.info({ documentId }, 'Collaboration room cleaned up');
  }

  /**
   * Convert a Yjs document back to CDM JSON for persistence.
   */
  private yjsDocToCDM(doc: Y.Doc): any {
    const title = doc.getText('title').toString();
    const sections = doc.getArray('sections');

    return {
      title,
      sections: sections.toArray().map((ySection: any) => ({
        id: ySection.get('id'),
        title: ySection.get('title'),
        sortOrder: ySection.get('sortOrder'),
        slides: (ySection.get('slides') as Y.Array<any>)?.toArray().map((ySlide: any) => ({
          id: ySlide.get('id'),
          layout: ySlide.get('layout'),
          sortOrder: ySlide.get('sortOrder'),
          transition: ySlide.get('transition'),
          blocks: (ySlide.get('blocks') as Y.Array<any>)?.toArray().map((yBlock: any) => ({
            id: yBlock.get('id'),
            type: yBlock.get('type'),
            sortOrder: yBlock.get('sortOrder'),
            data: Object.fromEntries((yBlock.get('data') as Y.Map<any>)?.entries() || []),
          })) || [],
          speakerNotes: ySlide.get('speakerNotes')?.toString() || null,
        })) || [],
      })),
    };
  }
}
```

---

## 3. Presence & Cursors (Awareness Protocol)

```typescript
// services/api/src/collaboration/PresenceManager.ts

import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';

/**
 * User presence state broadcast via Yjs awareness protocol.
 * Each connected user shares:
 * - Display name and avatar
 * - Current slide they're viewing
 * - Block they're editing (cursor position)
 * - Assigned color for visual distinction
 */
export interface PresenceState {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  color: string;
  currentSlideId: string | null;
  editingBlockId: string | null;
  cursorPosition: {
    slideId: string;
    blockId: string;
    offset: number;
  } | null;
  lastActiveAt: number; // Unix timestamp
}

const PRESENCE_COLORS = [
  '#EF4444', '#F59E0B', '#10B981', '#3B82F6',
  '#8B5CF6', '#EC4899', '#06B6D4', '#84CC16',
];

export class PresenceManager {
  private awareness: Awareness;
  private colorIndex = 0;

  constructor(doc: Y.Doc) {
    this.awareness = new Awareness(doc);
  }

  /**
   * Set the local user's presence state.
   */
  setLocalState(state: Omit<PresenceState, 'color'>): void {
    this.awareness.setLocalState({
      ...state,
      color: PRESENCE_COLORS[this.colorIndex++ % PRESENCE_COLORS.length],
    });
  }

  /**
   * Get all connected users' presence states.
   */
  getConnectedUsers(): PresenceState[] {
    const states: PresenceState[] = [];
    this.awareness.getStates().forEach((state) => {
      if (state) states.push(state as PresenceState);
    });
    return states;
  }

  /**
   * Listen for presence changes.
   */
  onChange(callback: (users: PresenceState[]) => void): void {
    this.awareness.on('change', () => {
      callback(this.getConnectedUsers());
    });
  }
}
```

---

## 4. Commenting System (V2)

```
Commenting is handled via the API (not Yjs/CRDT) because comments
don't need conflict resolution — they're append-only.

Storage: Postgres (comments table with thread support)
Resolution: Standard REST API (POST/GET/PUT/DELETE)
Notifications: WebSocket event broadcast to collaborators

Comment anchoring: each comment references a slideId + blockId
to anchor it to a specific element on a slide.
```

---

*DELIVERABLE 9 COMPLETE*

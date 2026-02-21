import { PrismaClient } from '@prisma/client';

export type AuditAction =
    | 'document.create'
    | 'document.update'
    | 'document.delete'
    | 'document.export'
    | 'template.create'
    | 'template.update'
    | 'datasource.create'
    | 'datasource.delete'
    | 'workflow.create'
    | 'workflow.run'
    | 'auth.login'
    | 'auth.register'
    | 'member.invite'
    | 'member.remove';

export async function logAuditEvent(
    prisma: PrismaClient,
    event: {
        workspaceId: string;
        userId: string;
        action: AuditAction;
        resourceType: string;
        resourceId: string;
        metadata?: Record<string, unknown>;
        ipAddress?: string;
        userAgent?: string;
    },
): Promise<void> {
    await prisma.auditLog.create({ data: event });
}

import { FastifyRequest, FastifyReply } from 'fastify';

type Permission =
    | 'document:create' | 'document:edit' | 'document:delete' | 'document:view' | 'document:export'
    | 'template:manage' | 'datasource:manage' | 'credential:manage'
    | 'workflow:manage' | 'member:manage' | 'workspace:settings'
    | 'ai:generate' | 'share:create';

const ROLE_PERMISSIONS: Record<string, Permission[]> = {
    OWNER: [
        'document:create', 'document:edit', 'document:delete', 'document:view', 'document:export',
        'template:manage', 'datasource:manage', 'credential:manage',
        'workflow:manage', 'member:manage', 'workspace:settings',
        'ai:generate', 'share:create',
    ],
    EDITOR: [
        'document:create', 'document:edit', 'document:delete', 'document:view', 'document:export',
        'template:manage', 'ai:generate', 'share:create',
    ],
    VIEWER: ['document:view', 'document:export'],
    DATA_MANAGER: [
        'document:create', 'document:edit', 'document:view', 'document:export',
        'template:manage', 'datasource:manage', 'credential:manage', 'ai:generate', 'share:create',
    ],
    WORKFLOW_MANAGER: [
        'document:create', 'document:edit', 'document:view', 'document:export',
        'template:manage', 'workflow:manage', 'ai:generate', 'share:create',
    ],
};

export function requirePermission(...permissions: Permission[]) {
    return async (request: FastifyRequest, reply: FastifyReply) => {
        const { role } = request.user;
        const userPermissions = ROLE_PERMISSIONS[role] || [];
        const hasPermission = permissions.every((p) => userPermissions.includes(p));
        if (!hasPermission) {
            return reply.status(403).send({
                error: 'FORBIDDEN',
                message: `Role ${role} lacks permission: ${permissions.join(', ')}`,
            });
        }
    };
}

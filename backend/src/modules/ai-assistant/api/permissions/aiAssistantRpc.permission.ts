import {rpcPermission} from '@platform/rpc/utils/rpcCorePermissionRef.util';

import {AiAssistantMcpApprovalPermission} from './aiAssistantMcpApproval.permission';

/** Who may call each ai-assistant RPC method; the controllers name these, never retype them. */
export const AI_ASSISTANT_PERMISSION = {
    open: rpcPermission.open(),
    canList: rpcPermission.check(AiAssistantMcpApprovalPermission, 'canList'),
    ownApprovals: rpcPermission.check(
        AiAssistantMcpApprovalPermission,
        'canReachOwnApprovals'
    ),
    routineMode: rpcPermission.check(
        AiAssistantMcpApprovalPermission,
        'canReachRoutineMode'
    )
} as const;

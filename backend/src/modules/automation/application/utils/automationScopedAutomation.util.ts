import {createHash} from 'node:crypto';

import type {Caller} from '@platform/rpc/Caller';
import type {ScopedAutomationPrincipal} from '../types/automationScopedAutomationRepository.types';

/** Injection token for what the service calls; AutomationModule provides `defaultDeps`. */
export const SCOPED_AUTOMATION_SERVICE_DEPS = 'ScopedAutomationServiceDeps';

export function hashScopedAutomationToken(token: string): string {
    return createHash('sha256').update(token, 'utf8').digest('hex');
}

export function scopedAutomationPrincipal(
    sender: Caller,
    tenantId: string
): ScopedAutomationPrincipal {
    const userId = sender.getUserId();
    if (!userId || sender.isTrusted()) {
        throw new Error('scoped automations require an authenticated user');
    }
    return {
        tenantId,
        userId,
        credentialId: sender.getCredentialId() ?? null
    };
}

import {
    automationApprovalBinding,
    isAutomationWrite
} from './aiAssistantMcpGovernance.util';

import type {HumanApprovalClass} from '../types/aiAssistantMcpGovernance.types';
import type {ApprovalCatalogFacts} from '../types/aiAssistantMcpGovernanceAi.types';

// Full-only namespaces (identity, trust, infrastructure, cross-tenant); RBAC still applies
const SENSITIVE_NAMESPACES = new Set([
    'auth',
    'alexa',
    'audit',
    'user',
    'user_group',
    'permission',
    'assignment',
    'persona',
    'policy',
    'domain_policy',
    'privacy',
    'restrictions',
    'identity',
    'credential',
    'certificate',
    'security',
    'backup',
    'firmware',
    'filetransfer',
    'ota',
    'admin',
    'bill',
    'billing',
    'plugin',
    'storage',
    'deviceingress',
    'discovery',
    'mail',
    'mcp_approval',
    'organization',
    'system',
    'waitingroom'
]);

const SENSITIVE_METHODS = new Set([
    'scopedautomation.create',
    'scopedautomation.update',
    'scopedautomation.delete',
    'scopedautomation.run',
    'job.cancel',
    'job.resume',
    'asset.migrateimages',
    'automation.create',
    'automation.update',
    'automation.setenabled',
    'automation.delete',
    'automation.graph.create',
    'automation.graph.update',
    'automation.graph.delete',
    'device.replacehardware',
    'virtualdevice.bluetooth.key.clear',
    'virtualdevice.bluetooth.key.setref'
]);

/** Grants durable access or admits into the fleet: needs a human, never always-allow */
const CREDENTIAL_METHODS = new Set([
    'user.createscopedpat',
    'user.createpat',
    'user.rotatepat',
    'user.rotatescopedpat',
    'user.bulkrotatepats',
    'user.createserviceuser',
    'user.createzitadeluser',
    'auth.mintscopedtoken',
    'identity.addoidcprovider',
    'certificate.signcsr',
    'certificate.issuedevicecert',
    'certificate.import',
    'plugin.upload',
    'waitingroom.acceptallstart',
    'waitingroom.acceptbulkstart',
    'discovery.admitdevice'
]);

/** Methods returning a secret are blocked over MCP: it would land in the AI transcript */
const SECRET_ISSUING_METHODS = new Set([
    'user.createscopedpat',
    'user.createpat',
    'user.rotatepat',
    'user.rotatescopedpat',
    'user.bulkrotatepats',
    'auth.mintscopedtoken'
]);

export function isSecretIssuingMethod(method: string): boolean {
    return SECRET_ISSUING_METHODS.has(method.trim().toLowerCase());
}

/** Issues credentials, identity or trust. See CREDENTIAL_METHODS. */
export function isCredentialMethod(method: string): boolean {
    return CREDENTIAL_METHODS.has(method.trim().toLowerCase());
}

/** One predicate so asking and remembering cannot drift apart */
export function requiresHumanApproval(
    write: {method: string; params: Record<string, unknown>},
    safety: {destructiveHint: boolean}
): boolean {
    return (
        safety.destructiveHint ||
        isCredentialMethod(write.method) ||
        isAutomationWrite(write.method, write.params)
    );
}

/** No remembering for access-issuing methods or automation writes a person must always see */
export function allowsStandingApproval(method: string): boolean {
    return (
        !isCredentialMethod(method) &&
        automationApprovalBinding(method) !== 'none'
    );
}

/** Tier A: needs a person even with the confirm token; derived from the sets above */
export function humanApprovalClass(
    write: {method: string; params: Record<string, unknown>},
    facts: ApprovalCatalogFacts
): HumanApprovalClass | null {
    if (!requiresHumanApproval(write, facts.safety)) return null;
    if (isCredentialMethod(write.method)) return 'credential';
    if (isAutomationWrite(write.method, write.params)) return 'automation';
    if (isSensitiveMethod(facts.namespace, facts.id)) return 'sensitive';
    if (facts.namespaceKind === 'device') return 'device';
    return null;
}

/** The full-only namespaces, published so an agent need not probe for them. */
export function sensitiveNamespaces(): string[] {
    return [...SENSITIVE_NAMESPACES].sort();
}

/** The full-only individual methods, for the same reason. */
export function sensitiveMethods(): string[] {
    return [...SENSITIVE_METHODS].sort();
}

/** Methods that always need a human, whatever the level. */
export function credentialMethods(): string[] {
    return [...CREDENTIAL_METHODS].sort();
}

export function isSensitiveNamespace(namespace: string): boolean {
    return SENSITIVE_NAMESPACES.has(namespace.toLowerCase());
}

export function isSensitiveMethod(namespace: string, method: string): boolean {
    return (
        isSensitiveNamespace(namespace) ||
        SENSITIVE_METHODS.has(method.toLowerCase())
    );
}

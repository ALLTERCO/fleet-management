import {DomainError} from '@platform/shared/errors/domainError';

import type {Counted} from '../types/deviceConnectionCertificate.types';

// AAD for private_key_encrypted at-rest binding.
export function privateKeyAad(tenantId: string, fingerprint: string): string {
    return `certificates:tenant:${tenantId}:fp:${fingerprint}`;
}

// Ingress routes by cert O; CSR subject is attacker-chosen, so reject any O != owning org
export function assertCertSubjectOrgMatches(
    meta: {metadata: {subject_o: string | null}},
    orgId: string
): void {
    const certOrg = meta.metadata.subject_o;
    if (certOrg !== null && certOrg !== orgId) {
        throw DomainError.invalidParams(
            'certificate subject O must match the owning organization'
        );
    }
}

// Strip total_count so items keep their wire shape.
export function withoutTotalCount<T>(rows: Array<Counted<T>>): T[] {
    return rows.map(({total_count: _, ...item}) => item as T);
}

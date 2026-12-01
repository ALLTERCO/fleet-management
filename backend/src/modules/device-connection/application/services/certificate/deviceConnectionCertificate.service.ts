import {
    CERTIFICATE_ISSUE_DEVICE_PARAMS_SCHEMA,
    type CertificateCoreResponse,
    type CertificateGetResponse,
    type CertificateImportedResponse,
    type CertificateIssueDeviceParams,
    type CertificatePushRow,
    type CertificateResponse,
    type CertificateSetGroupsParams,
    type CertificateSetGroupsResponse,
    type CertificateSetTagsParams,
    type CertificateSetTagsResponse,
    type CertificateSignCsrParams
} from '@contracts/certificate';
import {
    CertificateDeleteParamsSchemaDto,
    CertificateExportParamsSchemaDto,
    CertificateGetIssueDefaultsParamsSchemaDto,
    CertificateGetParamsSchemaDto,
    CertificateImportParamsSchemaDto,
    CertificateIssueDeviceParamsSchemaDto,
    CertificateListParamsSchemaDto,
    CertificateListPushesParamsSchemaDto,
    CertificatePreflightPushParamsSchemaDto,
    CertificatePushStatusParamsSchemaDto,
    CertificatePushToDevicesParamsSchemaDto,
    CertificateSetGroupsParamsSchemaDto,
    CertificateSetTagsParamsSchemaDto,
    CertificateSignCsrParamsSchemaDto,
    CertificateUpdateParamsSchemaDto
} from '@contracts/certificate.params.dto';
import {DOMAIN_ERRORS} from '@contracts/errors';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {DevicesRegistryFacade} from '@modules/devices/public/facade/devices.registry.facade';
import {IdentityAccessAuditFacade} from '@modules/identity-access/public/facade/identityAccess.audit.facade';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {OrganizationFacade} from '@modules/organization/public/facade/organization.facade';
import {Injectable} from '@nestjs/common';
import {envInt} from '@platform/config/envReader';
import {callMethod, queryRows} from '@platform/database/PostgresProvider';
import {requireOrganizationId} from '@platform/rpc/scope';
import {
    classifyByCode,
    rpcErrorCode,
    withOutcomeCounter
} from '@platform/rpc/services/rpcOutcomeCounter';
import RpcError from '@platform/rpc/types/RpcError';
import {
    buildListResponse,
    totalFromRows
} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';
import {SecretCrypto} from '@platform/shared/secretCrypto';

import {canManageAuthz} from '../../../../identity-access/application/services/component/authzPermissions';
import {
    assertCertSubjectOrgMatches,
    privateKeyAad,
    withoutTotalCount
} from '../../utils/deviceConnectionCertificate.util';
import {preflight} from '../../utils/deviceConnectionPreflight.util';
import {serviceUnavailable} from '../../utils/deviceConnectionUnavailable.util';
import {
    extractCsrSubjectCn,
    FmCaUnavailableError,
    isFmCaAvailable,
    issueDeviceCert,
    signValidatedCsr
} from './fmCaSigner';
import {parseCertificateChain} from './parser';
import {registryLookup} from './preflight';
import {resolvePushTargetDevices} from './targetResolver';

import type {Caller} from '@platform/rpc/Caller';
import type {Counted} from '../../types/deviceConnectionCertificate.types';

const SIGN_CSR_METRIC = 'certificate_sign_csr_total';
const SET_TAGS_METRIC = 'certificate_set_tags_total';
const SET_GROUPS_METRIC = 'certificate_set_groups_total';

// 'invalid' = unresolved cert id or bad payload; DB outages stay 'error' to avoid masking
const SET_TAGS_OUTCOME_BY_CODE: Record<number, string> = {
    [DOMAIN_ERRORS.ResourceNotFound.code]: 'invalid',
    [DOMAIN_ERRORS.ValidationFailed.code]: 'invalid',
    [-32602]: 'invalid'
};

// 'cross_tenant' only on cross-org reference rejection; the rest stay 'invalid' or 'error'
const SET_GROUPS_OUTCOME_BY_CODE: Record<number, string> = {
    [DOMAIN_ERRORS.CrossOrgReference.code]: 'cross_tenant',
    [DOMAIN_ERRORS.ResourceNotFound.code]: 'invalid',
    [DOMAIN_ERRORS.ValidationFailed.code]: 'invalid',
    [-32602]: 'invalid'
};

type FmIssuedDeviceCertImport = {
    orgId: string;
    actorId: string;
    name: string;
    pem: string;
    privateKeyEncrypted: string | null;
    meta: ReturnType<typeof parseCertificateChain>;
    shellyId: string;
    serial: string;
    validityDays: number | undefined;
};

async function importFmIssuedDeviceCert(
    i: FmIssuedDeviceCertImport,
    devicesEvents: DevicesEventsFacade,
    identityAudit: IdentityAccessAuditFacade
): Promise<CertificateImportedResponse> {
    const {meta} = i;
    const result = await callMethod('organization.fn_certificate_import', {
        p_tenant_id: i.orgId,
        p_name: i.name,
        p_kind: 'device',
        p_pem: i.pem,
        p_private_key_encrypted: i.privateKeyEncrypted,
        p_fingerprint_sha256: meta.fingerprint_sha256,
        p_subject_cn: meta.subject_cn,
        p_issuer_cn: meta.issuer_cn,
        p_sans: meta.sans,
        p_key_algo: meta.key_algo,
        p_chain_depth: meta.chain_depth,
        p_basic_constraints_ca: meta.basic_constraints_ca,
        p_not_before: meta.not_before,
        p_not_after: meta.not_after,
        p_slot_compat: meta.slot_compat,
        p_device_compatible: meta.device_compatible,
        p_incompat_reasons: meta.incompat_reasons,
        p_source: 'fm-issued',
        p_created_by: i.actorId,
        p_metadata: meta.metadata,
        p_tags: []
    });
    const rows = (result?.rows ?? []) as CertificateImportedResponse[];

    await identityAudit.writeCertificateEvent({
        tenantId: i.orgId,
        actorId: i.actorId,
        operation: 'issue_device_cert',
        certificateId: rows[0].id,
        shellyId: i.shellyId,
        fingerprintSha256: meta.fingerprint_sha256,
        serial: i.serial,
        validityDays: i.validityDays
    });
    devicesEvents.emitCertificateCreated(rows[0].id, i.name, i.orgId);
    return rows[0];
}

@Injectable()
export class DeviceConnectionCertificateService {
    private static readonly classifySetTags = classifyByCode(
        SET_TAGS_OUTCOME_BY_CODE
    );

    private static readonly classifySetGroups = classifyByCode(
        SET_GROUPS_OUTCOME_BY_CODE
    );

    constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly organization: OrganizationFacade,
        private readonly secretCrypto: SecretCrypto,
        private readonly devicesRegistry: DevicesRegistryFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly identityAudit: IdentityAccessAuditFacade
    ) {}

    // Shelly IDs are case-insensitive in the wild; compare lowercased so typed CSRs match
    async #assertDeviceBelongsToOrg(
        orgId: string,
        shellyId: string
    ): Promise<void> {
        const rows = (await queryRows(
            `SELECT 1
               FROM device.list
              WHERE organization_id = $1
                AND LOWER(external_id) = LOWER($2)
              LIMIT 1`,
            [orgId, shellyId]
        )) as unknown[];
        if (rows.length === 0) throw DomainError.notFound('device');
    }

    async list(p: CertificateListParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const limit = p.limit ?? 100;
        const offset = p.offset ?? 0;
        const rows = await DeviceConnectionCertificateService.callCertRows<
            Counted<CertificateResponse>
        >('organization.fn_certificate_list', {
            p_tenant_id: orgId,
            p_kind: p.kind ?? null,
            p_source: p.source ?? null,
            p_slot: p.slot ?? null,
            p_tag: p.tag ?? null,
            p_group_id: p.groupId ?? null,
            p_expiring_within_days: p.expiringWithinDays ?? null,
            p_limit: limit,
            p_offset: offset
        });
        return buildListResponse(
            withoutTotalCount(rows),
            totalFromRows(rows),
            limit,
            offset
        );
    }

    // Audited (no @NoAudit): Get can disclose the cert PEM, so it needs a forensic trail
    async get(p: CertificateGetParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const includePem = p.includePem === true && canManageAuthz(sender);
        const rows =
            await DeviceConnectionCertificateService.callCertRows<CertificateGetResponse>(
                'organization.fn_certificate_get',
                {p_id: p.id, p_tenant_id: orgId, p_include_pem: includePem}
            );
        if (rows.length === 0) throw DomainError.notFound('certificate');
        return rows[0];
    }

    async import(p: CertificateImportParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        const meta = parseCertificateChain(p.pem, {
            privateKeyPem: p.privateKeyPem
        });
        // Ingress O-routes device leaf certs, so an imported one must bind to the importing org
        if (p.kind === 'device') assertCertSubjectOrgMatches(meta, orgId);
        const encryptedKey = p.privateKeyPem
            ? this.secretCrypto.encryptStringSecret(p.privateKeyPem, {
                  additionalData: privateKeyAad(orgId, meta.fingerprint_sha256)
              })
            : null;

        const result = await callMethod('organization.fn_certificate_import', {
            p_tenant_id: orgId,
            p_name: p.name,
            p_kind: p.kind,
            p_pem: p.pem,
            p_private_key_encrypted: encryptedKey,
            p_fingerprint_sha256: meta.fingerprint_sha256,
            p_subject_cn: meta.subject_cn,
            p_issuer_cn: meta.issuer_cn,
            p_sans: meta.sans,
            p_key_algo: meta.key_algo,
            p_chain_depth: meta.chain_depth,
            p_basic_constraints_ca: meta.basic_constraints_ca,
            p_not_before: meta.not_before,
            p_not_after: meta.not_after,
            p_slot_compat: meta.slot_compat,
            p_device_compatible: meta.device_compatible,
            p_incompat_reasons: meta.incompat_reasons,
            p_source: 'imported',
            p_created_by: actorId,
            p_metadata: meta.metadata,
            p_tags: p.tags ?? []
        });
        const rows = (result?.rows ?? []) as CertificateImportedResponse[];
        const wasExisting = rows[0]?.was_existing === true;

        await this.identityAudit.writeCertificateEvent({
            tenantId: orgId,
            actorId,
            operation: wasExisting ? 'import_existing' : 'import',
            certificateId: rows[0].id,
            kind: p.kind,
            fingerprintSha256: meta.fingerprint_sha256,
            hasPrivateKey: encryptedKey !== null,
            wasExisting
        });
        // Re-import of an existing cert changes the row, not the list.
        if (wasExisting) {
            this.devicesEvents.emitCertificateUpdated(rows[0].id, orgId);
        } else {
            this.devicesEvents.emitCertificateCreated(
                rows[0].id,
                rows[0].name,
                orgId
            );
        }
        return rows[0];
    }

    async update(p: CertificateUpdateParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        if (p.name === undefined) {
            throw DomainError.invalidParams('nothing to update');
        }
        const rows =
            await DeviceConnectionCertificateService.callCertRows<CertificateCoreResponse>(
                'organization.fn_certificate_update_name',
                {p_id: p.id, p_tenant_id: orgId, p_name: p.name}
            );
        if (rows.length === 0) throw DomainError.notFound('certificate');
        await this.identityAudit.writeCertificateEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'update',
            certificateId: p.id,
            name: p.name
        });
        this.devicesEvents.emitCertificateUpdated(p.id, orgId);
        return rows[0];
    }

    async delete(p: CertificateDeleteParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const result = await callMethod(
            'organization.fn_certificate_delete_safe',
            {p_id: p.id, p_tenant_id: orgId}
        );
        const summary = (result?.rows?.[0] as
            | {live_count: number; deleted_count: number}
            | undefined) ?? {live_count: 0, deleted_count: 0};
        if (summary.live_count > 0) {
            throw DomainError.invalidParams(
                'certificate is currently applied on at least one device — replace it first'
            );
        }
        if (summary.deleted_count === 0) {
            throw DomainError.notFound('certificate');
        }
        await this.identityAudit.writeCertificateEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'delete',
            certificateId: p.id
        });
        this.devicesEvents.emitCertificateDeleted(p.id, orgId);
        return {success: true};
    }

    async setTags(
        p: CertificateSetTagsParamsSchemaDto,
        sender: Caller
    ): Promise<CertificateSetTagsResponse> {
        return withOutcomeCounter({
            metric: SET_TAGS_METRIC,
            classify: DeviceConnectionCertificateService.classifySetTags,
            run: () => this.#setTagsStaged(p, sender)
        });
    }

    async #setTagsStaged(
        p: CertificateSetTagsParams,
        sender: Caller
    ): Promise<CertificateSetTagsResponse> {
        const orgId = requireOrganizationId(sender);
        const result = await callMethod(
            'organization.fn_certificate_set_tags',
            {p_id: p.id, p_tenant_id: orgId, p_tags: p.tags}
        );
        const row = result?.rows?.[0] as
            | {id: string; tags: string[]}
            | undefined;
        if (!row) throw DomainError.notFound('certificate');
        this.devicesEvents.emitCertificateUpdated(row.id, orgId);
        return {id: row.id, tags: row.tags};
    }

    async setGroups(
        p: CertificateSetGroupsParamsSchemaDto,
        sender: Caller
    ): Promise<CertificateSetGroupsResponse> {
        return withOutcomeCounter({
            metric: SET_GROUPS_METRIC,
            classify: DeviceConnectionCertificateService.classifySetGroups,
            run: () => this.#setGroupsStaged(p, sender)
        });
    }

    async #setGroupsStaged(
        p: CertificateSetGroupsParams,
        sender: Caller
    ): Promise<CertificateSetGroupsResponse> {
        const orgId = requireOrganizationId(sender);
        const actor = sender.getUser()?.username ?? null;
        const result = await callMethod(
            'organization.fn_certificate_set_groups',
            {
                p_id: p.id,
                p_tenant_id: orgId,
                p_group_ids: p.groupIds,
                p_actor: actor
            }
        );
        const row = result?.rows?.[0] as
            | {fn_certificate_set_groups: number[]}
            | undefined;
        this.devicesEvents.emitCertificateUpdated(p.id, orgId);
        return {
            id: p.id,
            device_group_ids: row?.fn_certificate_set_groups ?? []
        };
    }

    async export(p: CertificateExportParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const result = await callMethod(
            'organization.fn_certificate_export_row',
            {p_id: p.id, p_tenant_id: orgId}
        );
        const rows = (result?.rows ?? []) as Array<{
            id: string;
            name: string;
            pem: string;
            private_key_encrypted: string | null;
            source: string;
            fingerprint_sha256: string;
        }>;
        if (rows.length === 0) throw DomainError.notFound('certificate');
        const row = rows[0];
        const out: {
            id: string;
            name: string;
            pem: string;
            privateKeyPem?: string;
        } = {id: row.id, name: row.name, pem: row.pem};
        if (p.includePrivateKey === true && row.private_key_encrypted) {
            out.privateKeyPem = this.secretCrypto.decryptStringSecret(
                row.private_key_encrypted,
                {
                    additionalData: privateKeyAad(orgId, row.fingerprint_sha256)
                }
            );
        }
        await this.identityAudit.writeCertificateEvent({
            tenantId: orgId,
            actorId: sender.getUser()?.username ?? 'unknown',
            operation: 'export',
            certificateId: p.id,
            includePrivateKey: p.includePrivateKey === true,
            fingerprintSha256: row.fingerprint_sha256
        });
        return out;
    }

    async getIssueDefaults(
        _params: CertificateGetIssueDefaultsParamsSchemaDto
    ) {
        return {
            defaultValidityDays: envInt('FM_CERT_DEVICE_VALIDITY_DAYS', 365, 1),
            maxValidityDays: envInt('FM_CERT_DEVICE_MAX_VALIDITY_DAYS', 3650, 1)
        };
    }

    async issueDeviceCert(
        p: CertificateIssueDeviceParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();
        await this.#assertDeviceBelongsToOrg(orgId, p.shellyId);
        await this.identityAccess.assertDeviceUpdateAccess(sender, [
            p.shellyId
        ]);

        return this.#issueDeviceCertificateForOrg(p, orgId, actorId);
    }

    async issueProvisioningDeviceCert(params: unknown, sender: Caller) {
        if (!canManageAuthz(sender)) throw RpcError.Unauthorized();
        const p = validateOrThrow<CertificateIssueDeviceParams>(
            params,
            CERTIFICATE_ISSUE_DEVICE_PARAMS_SCHEMA
        );
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();
        return this.#issueDeviceCertificateForOrg(p, orgId, actorId);
    }

    async #issueDeviceCertificateForOrg(
        p: CertificateIssueDeviceParams,
        orgId: string,
        actorId: string
    ): Promise<CertificateImportedResponse> {
        if (!isFmCaAvailable()) {
            throw serviceUnavailable(
                'fm-ca',
                'FM CA is not mounted — verify FM_LOCAL_CA_DIR and the deploy/state/tls volume mount'
            );
        }

        let issued: Awaited<ReturnType<typeof issueDeviceCert>>;
        try {
            issued = await issueDeviceCert({
                shellyId: p.shellyId,
                organizationId: orgId,
                validityDays: p.validityDays
            });
        } catch (err) {
            if (err instanceof FmCaUnavailableError) {
                throw serviceUnavailable('fm-ca', err.message);
            }
            throw err;
        }

        const meta = parseCertificateChain(issued.pem, {
            privateKeyPem: issued.privateKeyPem
        });
        assertCertSubjectOrgMatches(meta, orgId);
        const encryptedKey = this.secretCrypto.encryptStringSecret(
            issued.privateKeyPem,
            {
                additionalData: privateKeyAad(orgId, meta.fingerprint_sha256)
            }
        );
        const name = p.name ?? `Device cert — ${p.shellyId}`;

        // Reuse fn_certificate_import with source='fm-issued' and kind locked to 'device'
        return importFmIssuedDeviceCert(
            {
                orgId,
                actorId,
                name,
                pem: issued.pem,
                privateKeyEncrypted: encryptedKey,
                meta,
                shellyId: p.shellyId,
                serial: issued.serial,
                validityDays: p.validityDays
            },
            this.devicesEvents,
            this.identityAudit
        );
    }

    async signCsr(p: CertificateSignCsrParamsSchemaDto, sender: Caller) {
        return withOutcomeCounter({
            metric: SIGN_CSR_METRIC,
            classify: DeviceConnectionCertificateService.classifySignCsr,
            run: () => this.#signCsrIssued(p, sender)
        });
    }

    async #signCsrIssued(
        p: CertificateSignCsrParams,
        sender: Caller
    ): Promise<CertificateImportedResponse> {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        if (!isFmCaAvailable()) {
            throw serviceUnavailable(
                'fm-ca',
                'FM CA is not mounted — verify FM_LOCAL_CA_DIR and the deploy/state/tls volume mount'
            );
        }

        const subjectCn = await extractCsrSubjectCn(p.csrPem);
        await this.#assertDeviceBelongsToOrg(orgId, subjectCn);

        let signed: Awaited<ReturnType<typeof signValidatedCsr>>;
        try {
            signed = await signValidatedCsr({
                csrPem: p.csrPem,
                subjectCn,
                organizationId: orgId,
                validityDays: p.validityDays
            });
        } catch (err) {
            if (err instanceof FmCaUnavailableError) {
                throw serviceUnavailable('fm-ca', err.message);
            }
            throw err;
        }

        // Operator keeps the private key (on the CSR's device); only the signed leaf is persisted
        const meta = parseCertificateChain(signed.pem);
        // Defensive: the signer already stamps O=orgId, so this fires only on a regression
        assertCertSubjectOrgMatches(meta, orgId);
        const name = p.name ?? `CSR-signed — ${signed.subjectCn}`;

        return importFmIssuedDeviceCert(
            {
                orgId,
                actorId,
                name,
                pem: signed.pem,
                privateKeyEncrypted: null,
                meta,
                shellyId: signed.subjectCn,
                serial: signed.serial,
                validityDays: p.validityDays
            },
            this.devicesEvents,
            this.identityAudit
        );
    }

    async preflightPush(
        p: CertificatePreflightPushParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender);
        const result = await callMethod(
            'organization.fn_certificate_get_preflight',
            {p_id: p.certificateId, p_tenant_id: orgId}
        );
        const certRows = (result?.rows ?? []) as Array<{
            slot_compat: string[] | null;
            key_algo: string | null;
        }>;
        if (certRows.length === 0) throw DomainError.notFound('certificate');
        const deviceIds = await resolvePushTargetDevices(orgId, p.target);
        return preflight(
            deviceIds,
            p.slot,
            certRows[0],
            registryLookup(this.devicesRegistry)
        );
    }

    async pushToDevices(
        p: CertificatePushToDevicesParamsSchemaDto,
        sender: Caller
    ) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        // Tenant ownership + slot compatibility check.
        const compatResult = await callMethod(
            'organization.fn_certificate_get_slot_compat',
            {p_id: p.certificateId, p_tenant_id: orgId}
        );
        const certRows = (compatResult?.rows ?? []) as Array<{
            id: string;
            slot_compat: string[] | null;
        }>;
        if (certRows.length === 0) throw DomainError.notFound('certificate');
        const compat = certRows[0].slot_compat ?? [];
        if (!compat.includes(p.slot)) {
            throw DomainError.invalidParams(
                `slot ${p.slot} is not in cert.slot_compat (allowed: ${compat.join(', ') || 'none'})`
            );
        }

        const deviceIds = await resolvePushTargetDevices(orgId, p.target);
        if (deviceIds.length === 0) {
            throw DomainError.invalidParams(
                'target resolves to zero in-tenant devices'
            );
        }
        await this.identityAccess.assertDeviceUpdateAccess(sender, deviceIds);

        const jobId = await this.organization.createCertificateJob({
            tenantId: orgId,
            certificateId: p.certificateId,
            slot: p.slot,
            target: p.target,
            createdBy: actorId,
            authority: this.organization.snapshotJobAuthority(
                sender,
                orgId,
                'update'
            )
        });

        await this.organization.enqueueCertificateTargets({
            jobId,
            tenantId: orgId,
            certificateId: p.certificateId,
            slot: p.slot,
            deviceIds
        });

        await this.identityAudit.writeCertificateEvent({
            tenantId: orgId,
            actorId,
            operation: 'push',
            certificateId: p.certificateId,
            jobId,
            slot: p.slot,
            deviceCount: deviceIds.length,
            target: p.target
        });

        return {jobId, deviceCount: deviceIds.length};
    }

    async pushStatus(p: CertificatePushStatusParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const jobResult = await callMethod(
            'organization.fn_certificate_job_status',
            {p_job_id: p.jobId, p_tenant_id: orgId}
        );
        const jobs = (jobResult?.rows ?? []) as Array<{
            id: string;
            tenant_id: string;
            certificate_id: string;
            slot: string;
            target_summary: unknown;
            status: string;
            started_at: string | null;
            finished_at: string | null;
            created_at: string;
            created_by: string | null;
        }>;
        if (jobs.length === 0) throw DomainError.notFound('certificate_job');
        const rowsResult = await callMethod(
            'organization.fn_certificate_push_rows_by_job',
            {p_job_id: p.jobId, p_tenant_id: orgId}
        );
        const rows = (rowsResult?.rows ?? []) as CertificatePushRow[];
        return {job: jobs[0], rows};
    }

    async listPushes(p: CertificateListPushesParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const limit = p.limit ?? 100;
        const offset = p.offset ?? 0;
        const result = await callMethod(
            'organization.fn_certificate_list_pushes',
            {
                p_tenant_id: orgId,
                p_certificate_id: p.certificateId ?? null,
                p_device_id: p.deviceId ?? null,
                p_job_id: p.jobId ?? null,
                p_limit: limit,
                p_offset: offset
            }
        );
        const rows = (result?.rows ?? []) as Array<Counted<CertificatePushRow>>;
        return buildListResponse(
            withoutTotalCount(rows),
            totalFromRows(rows),
            limit,
            offset
        );
    }

    // ServiceUnavailable only comes from serviceUnavailable('fm-ca') in SignCsr
    private static classifySignCsr(err: unknown): string {
        const code = rpcErrorCode(err);
        if (code === DOMAIN_ERRORS.ServiceUnavailable.code)
            return 'fm_ca_unavailable';
        if (code === DOMAIN_ERRORS.ResourceNotFound.code)
            return 'subject_mismatch';
        return 'csr_invalid';
    }

    private static async callCertRows<T>(
        fn: string,
        params: Record<string, unknown>
    ): Promise<T[]> {
        const result = await callMethod(fn, params);
        return (result?.rows ?? []) as T[];
    }
}

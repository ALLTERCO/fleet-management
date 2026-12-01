import {
    CREDENTIAL_LIST_PARAMS_SCHEMA,
    type CredentialClearParams,
    type CredentialGetManyResult,
    type CredentialJobResponse,
    type CredentialListParams,
    type CredentialPushRow,
    type CredentialRotateParams,
    type CredentialSetParams,
    type DeviceCredentialResponse
} from '@contracts/credential';
import {
    CredentialClearParamsSchemaDto,
    CredentialConfirmOldParamsSchemaDto,
    CredentialGetManyParamsSchemaDto,
    CredentialGetParamsSchemaDto,
    CredentialListFailedParamsSchemaDto,
    CredentialListPushesParamsSchemaDto,
    CredentialPushStatusParamsSchemaDto,
    CredentialRetryParamsSchemaDto,
    CredentialRevealParamsSchemaDto,
    CredentialRotateParamsSchemaDto,
    CredentialSetParamsSchemaDto
} from '@contracts/credential.params.dto';
import {DOMAIN_ERRORS} from '@contracts/errors';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {IdentityAccessAuditFacade} from '@modules/identity-access/public/facade/identityAccess.audit.facade';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {OrganizationFacade} from '@modules/organization/public/facade/organization.facade';
import {Injectable} from '@nestjs/common';
import {envBool, envInt} from '@platform/config/envReader';
import {tuning} from '@platform/config/tuning';
import {callMethod} from '@platform/database/PostgresProvider';
import {jsonbParam} from '@platform/database/utils/databasePostgresJsonb.util';
import {requireOrganizationId} from '@platform/rpc/scope';
import {
    classifyByCode,
    withOutcomeCounter
} from '@platform/rpc/services/rpcOutcomeCounter';
import RpcError from '@platform/rpc/types/RpcError';
import {
    isMicrosecondTimeUuidKey,
    keysetListPage,
    keysetPageRequest
} from '@platform/rpc/utils/keysetPage';
import {
    buildListResponse,
    totalFromRows
} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';
import {SecretCrypto} from '@platform/shared/secretCrypto';
import {runBoundedParallel} from '@platform/shared/services/runBoundedParallel';

import {
    passwordAad,
    withoutTotalCount
} from '../../utils/deviceConnectionCredential.util';
import {computeHa1} from '../../utils/deviceConnectionPasswordGen.util';
import {CredentialDigestCrypto} from './digestCrypto';
import {generatePassword} from './passwordGen';

import type {Caller} from '@platform/rpc/Caller';
import type {Counted} from '../../types/deviceConnectionCredential.types';

const SET_METRIC = 'credential_set_total';
const ROTATE_METRIC = 'credential_rotate_total';
const CLEAR_METRIC = 'credential_clear_total';

// stage_failed means staging returned no push id; other failures keep their own labels
const UNAUTHORIZED_CODE = -32000;
const INVALID_PARAMS_CODE = -32602;

const STAGE_OUTCOME_BY_CODE: Record<number, string> = {
    [UNAUTHORIZED_CODE]: 'unauthorized',
    [DOMAIN_ERRORS.OrgScopeRequired.code]: 'unauthorized',
    [INVALID_PARAMS_CODE]: 'stage_failed'
};

function revealRateLimitPerDay(): number {
    return envInt('FM_CREDENTIAL_REVEAL_PER_ADMIN_PER_DAY', 30, 1);
}
function revealRequiresReauth(): boolean {
    return envBool('FM_CREDENTIAL_REVEAL_REQUIRE_REAUTH', true);
}

// List fns with keyset paging also emit the row's sort key.
type Keyed<T> = T & {total_count?: number | null; cursor_key?: unknown};

@Injectable()
export class DeviceConnectionCredentialService {
    private static readonly classifyStageFailure = classifyByCode(
        STAGE_OUTCOME_BY_CODE
    );

    constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly organization: OrganizationFacade,
        private readonly digestCrypto: CredentialDigestCrypto,
        private readonly secretCrypto: SecretCrypto,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly identityAudit: IdentityAccessAuditFacade
    ) {}

    async list(params: unknown, sender: Caller) {
        const p = validateOrThrow<CredentialListParams>(
            params,
            CREDENTIAL_LIST_PARAMS_SCHEMA
        );
        const orgId = requireOrganizationId(sender);
        const page = keysetPageRequest(p, {
            defaultLimit: 100,
            isKey: isMicrosecondTimeUuidKey
        });
        const rows = (await DeviceConnectionCredentialService.callCredRows(
            'organization.fn_credential_page',
            {
                p_tenant_id: orgId,
                p_device_id: p.deviceId ?? null,
                p_status: p.status ?? null,
                p_limit: page.fetchLimit,
                p_offset: page.offset,
                p_after: page.after ? jsonbParam(page.after) : null,
                p_skip_total: page.after !== null
            }
        )) as Array<Keyed<DeviceCredentialResponse>>;
        return keysetListPage(rows, {
            page,
            isRow: () => true,
            toItem: ({total_count: _, cursor_key: __, ...item}) =>
                item as DeviceCredentialResponse
        });
    }

    async get(p: CredentialGetParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const rows = await DeviceConnectionCredentialService.callCredRows(
            'organization.fn_credential_get',
            {
                p_tenant_id: orgId,
                p_device_id: p.deviceId
            }
        );
        if (rows.length === 0) throw DomainError.notFound('device_credential');
        return rows[0];
    }

    async getMany(
        p: CredentialGetManyParamsSchemaDto,
        sender: Caller
    ): Promise<CredentialGetManyResult> {
        const orgId = requireOrganizationId(sender);
        const items = await DeviceConnectionCredentialService.callCredRows(
            'organization.fn_credential_get_many',
            {p_tenant_id: orgId, p_device_ids: p.deviceIds}
        );
        const found = new Set(items.map((item) => item.device_id));
        const missingIds = p.deviceIds.filter((id) => !found.has(id));
        return {items, missingIds};
    }

    async reveal(p: CredentialRevealParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        const limit = revealRateLimitPerDay();
        const countResult = await callMethod(
            'organization.fn_credential_reveal_count_24h',
            {p_tenant_id: orgId, p_actor_id: actorId}
        );
        const used =
            (
                countResult?.rows?.[0] as
                    | {fn_credential_reveal_count_24h?: number}
                    | undefined
            )?.fn_credential_reveal_count_24h ?? 0;
        if (used >= limit) {
            throw DomainError.invalidParams(
                `reveal rate limit exceeded: ${limit}/24h. Wait or raise FM_CREDENTIAL_REVEAL_PER_ADMIN_PER_DAY.`
            );
        }

        if (revealRequiresReauth() && !sender.isMfaPresent()) {
            throw DomainError.invalidParams(
                're-authentication required (FM_CREDENTIAL_REVEAL_REQUIRE_REAUTH=true)'
            );
        }

        const pwResult = await callMethod(
            'organization.fn_credential_get_password',
            {p_tenant_id: orgId, p_device_id: p.deviceId}
        );
        const rows = (pwResult?.rows ?? []) as Array<{
            password_encrypted: string;
            realm: string;
            username: string;
        }>;
        if (rows.length === 0) throw DomainError.notFound('device_credential');

        // Audit before decrypt so a decrypt failure still burns rate-limit quota.
        await callMethod('organization.fn_credential_reveal_audit', {
            p_tenant_id: orgId,
            p_actor_id: actorId,
            p_device_id: p.deviceId,
            p_justification: p.justification ?? null
        });
        const password = this.secretCrypto.decryptStringSecret(
            rows[0].password_encrypted,
            {
                additionalData: passwordAad(orgId, p.deviceId)
            }
        );

        await this.identityAudit.writeCredentialEvent({
            tenantId: orgId,
            actorId,
            operation: 'reveal',
            credentialKind: 'device_credential',
            targetId: p.deviceId,
            hasJustification: !!p.justification
        });
        return {
            deviceId: p.deviceId,
            username: rows[0].username,
            realm: rows[0].realm,
            password
        };
    }

    // device_credentials is untouched until the worker confirms the device
    private async stagePush(
        orgId: string,
        jobId: string,
        deviceId: string,
        password: string,
        actorId: string
    ): Promise<number> {
        const newHa1 = computeHa1('admin', deviceId, password);
        const encrypted = this.secretCrypto.encryptStringSecret(password, {
            additionalData: passwordAad(orgId, deviceId)
        });
        return this.#stagePushRaw(
            orgId,
            jobId,
            deviceId,
            newHa1,
            encrypted,
            actorId
        );
    }

    // null ha1 + null password -> worker sends Shelly.SetAuth with ha1=null.
    private async stagePushClear(
        orgId: string,
        jobId: string,
        deviceId: string,
        actorId: string
    ): Promise<number> {
        return this.#stagePushRaw(orgId, jobId, deviceId, null, null, actorId);
    }

    async #stagePushRaw(
        orgId: string,
        jobId: string,
        deviceId: string,
        ha1NewHex: string | null,
        passwordEncrypted: string | null,
        actorId: string
    ): Promise<number> {
        const result = await callMethod(
            'organization.fn_credential_stage_push',
            {
                p_job_id: jobId,
                p_tenant_id: orgId,
                p_device_id: deviceId,
                p_ha1_new_hex:
                    ha1NewHex === null
                        ? null
                        : this.digestCrypto.encryptCredentialDigest(
                              ha1NewHex,
                              orgId,
                              deviceId
                          ),
                p_password_encrypted: passwordEncrypted,
                p_requested_by: actorId
            }
        );
        const row = result?.rows?.[0] as
            | {fn_credential_stage_push?: number}
            | undefined;
        if (!row?.fn_credential_stage_push) {
            throw DomainError.invalidParams(
                `stagePush returned no push id for device ${deviceId}`
            );
        }
        return row.fn_credential_stage_push;
    }

    async set(p: CredentialSetParamsSchemaDto, sender: Caller) {
        return withOutcomeCounter({
            metric: SET_METRIC,
            classify: DeviceConnectionCredentialService.classifyStageFailure,
            run: () => this.#setStaged(p, sender)
        });
    }

    async #setStaged(p: CredentialSetParams, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        // Per-device authz: canManageAuthz alone would let a tenant admin target any deviceId
        await this.identityAccess.assertDeviceUpdateAccess(sender, [
            p.deviceId
        ]);

        const jobId = await this.organization.createCredentialJob({
            tenantId: orgId,
            mode: 'set',
            target: {deviceIds: [p.deviceId]},
            createdBy: actorId,
            authority: this.organization.snapshotJobAuthority(
                sender,
                orgId,
                'update'
            )
        });
        const pushId = await this.stagePush(
            orgId,
            jobId,
            p.deviceId,
            p.password,
            actorId
        );

        // No password hash in audit: it would be an offline brute-force target if the DB leaks
        await this.identityAudit.writeCredentialEvent({
            tenantId: orgId,
            actorId,
            operation: 'set',
            credentialKind: 'device_credential',
            targetId: p.deviceId,
            jobId
        });
        this.devicesEvents.emitCredentialChanged(p.deviceId, orgId);
        return {
            jobId,
            pushId,
            deviceId: p.deviceId,
            username: 'admin',
            realm: p.deviceId,
            password: p.password
        };
    }

    async rotate(p: CredentialRotateParamsSchemaDto, sender: Caller) {
        return withOutcomeCounter({
            metric: ROTATE_METRIC,
            classify: DeviceConnectionCredentialService.classifyStageFailure,
            run: () => this.#rotateStaged(p, sender)
        });
    }

    async #rotateStaged(p: CredentialRotateParams, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        const target = p.target;
        const ids = (target.deviceIds ?? []).slice();
        if (ids.length === 0) {
            throw DomainError.invalidParams(
                'rotate currently requires explicit deviceIds — group/tag expansion lands in PR follow-up'
            );
        }

        await this.identityAccess.assertDeviceUpdateAccess(sender, ids);

        const includeFlagged = p.includeFlagged === true;
        if (!includeFlagged) {
            const result = await callMethod(
                'organization.fn_credential_list_flagged_ids',
                {p_tenant_id: orgId, p_device_ids: ids}
            );
            const flagged = (result?.rows ?? []) as Array<{device_id: string}>;
            const flaggedSet = new Set(flagged.map((f) => f.device_id));
            const filtered = ids.filter((id) => !flaggedSet.has(id));
            if (filtered.length === 0) {
                throw DomainError.invalidParams(
                    'all targeted devices are flagged; pass includeFlagged=true to rotate them anyway'
                );
            }
            ids.length = 0;
            ids.push(...filtered);
        }

        const jobId = await this.organization.createCredentialJob({
            tenantId: orgId,
            mode: 'rotate',
            target: {deviceIds: ids},
            createdBy: actorId,
            authority: this.organization.snapshotJobAuthority(
                sender,
                orgId,
                'update'
            )
        });

        // Distinct devices take distinct advisory locks, so parallel staging is safe
        const settled = await runBoundedParallel({
            tasks: ids,
            run: async (id) => {
                const password = generatePassword();
                const pushId = await this.stagePush(
                    orgId,
                    jobId,
                    id,
                    password,
                    actorId
                );
                return {deviceId: id, password, pushId};
            },
            concurrency: tuning.deviceIngress.credentialStageConcurrency,
            perTaskTimeoutMs: tuning.deviceIngress.credentialStageTimeoutMs,
            label: 'credential-rotate-stage',
            failFast: true
        });
        const results = settled.map((r) => {
            if (r.status === 'rejected') throw r.reason;
            return r.value;
        });

        await this.identityAudit.writeCredentialEvent({
            tenantId: orgId,
            actorId,
            operation: 'rotate',
            credentialKind: 'device_credential',
            targetId: 'bulk',
            jobId,
            deviceCount: ids.length
        });
        for (const r of results) {
            this.devicesEvents.emitCredentialChanged(r.deviceId, orgId);
        }
        return {jobId, results};
    }

    async clear(p: CredentialClearParamsSchemaDto, sender: Caller) {
        return withOutcomeCounter({
            metric: CLEAR_METRIC,
            classify: DeviceConnectionCredentialService.classifyStageFailure,
            run: () => this.#clearStaged(p, sender)
        });
    }

    async #clearStaged(p: CredentialClearParams, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        const ids = p.target.deviceIds ?? [];
        if (ids.length === 0) {
            throw DomainError.invalidParams(
                'clear currently requires explicit deviceIds'
            );
        }
        await this.identityAccess.assertDeviceUpdateAccess(sender, ids);

        // Clear uses the same job and push pipeline as Set/Rotate; poll Credential.PushStatus
        const jobId = await this.organization.createCredentialJob({
            tenantId: orgId,
            mode: 'clear',
            target: {deviceIds: ids},
            createdBy: actorId,
            authority: this.organization.snapshotJobAuthority(
                sender,
                orgId,
                'update'
            )
        });
        const results: Array<{deviceId: string; pushId: number}> = [];
        for (const id of ids) {
            const pushId = await this.stagePushClear(orgId, jobId, id, actorId);
            results.push({deviceId: id, pushId});
        }

        await this.identityAudit.writeCredentialEvent({
            tenantId: orgId,
            actorId,
            operation: 'clear',
            credentialKind: 'device_credential',
            targetId: 'bulk',
            jobId,
            deviceCount: ids.length
        });
        for (const r of results) {
            this.devicesEvents.emitCredentialChanged(r.deviceId, orgId);
        }
        return {jobId, results};
    }

    async retry(p: CredentialRetryParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        const result = await callMethod(
            'organization.fn_credential_retry_push',
            {p_push_id: p.pushId, p_tenant_id: orgId}
        );
        const rows = (result?.rows ?? []) as Array<{
            id: number;
            job_id: string;
            device_id: string;
        }>;
        if (rows.length === 0) throw DomainError.notFound('credential_push');

        await this.identityAudit.writeCredentialEvent({
            tenantId: orgId,
            actorId,
            operation: 'retry',
            credentialKind: 'device_credential',
            targetId: rows[0].device_id,
            pushId: p.pushId,
            jobId: rows[0].job_id
        });
        return {success: true, pushId: rows[0].id};
    }

    async confirmOld(p: CredentialConfirmOldParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();

        const result = await callMethod(
            'organization.fn_credential_confirm_old',
            {p_push_id: p.pushId, p_tenant_id: orgId}
        );
        const rows = (result?.rows ?? []) as Array<{
            device_id: string;
            ha1_old_hex: string | null;
        }>;
        if (rows.length === 0) throw DomainError.notFound('credential_push');

        if (rows[0].ha1_old_hex) {
            await callMethod('organization.fn_credential_rollback_to_old', {
                p_tenant_id: orgId,
                p_device_id: rows[0].device_id,
                p_ha1_old_hex: rows[0].ha1_old_hex
            });
        }
        await this.identityAudit.writeCredentialEvent({
            tenantId: orgId,
            actorId,
            operation: 'confirm_old',
            credentialKind: 'device_credential',
            targetId: rows[0].device_id
        });
        return {success: true};
    }

    async listFailed(p: CredentialListFailedParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const limit = p.limit ?? 100;
        const offset = p.offset ?? 0;
        const rows = (await DeviceConnectionCredentialService.callCredRows(
            'organization.fn_credential_list_failed',
            {p_tenant_id: orgId, p_limit: limit, p_offset: offset}
        )) as Array<Counted<DeviceCredentialResponse>>;
        return buildListResponse(
            withoutTotalCount(rows),
            totalFromRows(rows),
            limit,
            offset
        );
    }

    async pushStatus(p: CredentialPushStatusParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const jobResult = await callMethod(
            'organization.fn_credential_job_status',
            {p_job_id: p.jobId, p_tenant_id: orgId}
        );
        const jobs = (jobResult?.rows ?? []) as CredentialJobResponse[];
        if (jobs.length === 0) throw DomainError.notFound('credential_job');
        const rowsResult = await callMethod(
            'organization.fn_credential_push_rows_by_job',
            {p_job_id: p.jobId, p_tenant_id: orgId}
        );
        const rows = (rowsResult?.rows ?? []) as CredentialPushRow[];
        return {job: jobs[0], rows};
    }

    async listPushes(p: CredentialListPushesParamsSchemaDto, sender: Caller) {
        const orgId = requireOrganizationId(sender);
        const limit = p.limit ?? 100;
        const offset = p.offset ?? 0;
        const result = await callMethod(
            'organization.fn_credential_list_pushes',
            {
                p_tenant_id: orgId,
                p_device_id: p.deviceId ?? null,
                p_job_id: p.jobId ?? null,
                p_status: p.status ?? null,
                p_limit: limit,
                p_offset: offset
            }
        );
        const rows = (result?.rows ?? []) as Array<Counted<CredentialPushRow>>;
        return buildListResponse(
            withoutTotalCount(rows),
            totalFromRows(rows),
            limit,
            offset
        );
    }

    private static async callCredRows(
        fn: string,
        params: Record<string, unknown>
    ): Promise<DeviceCredentialResponse[]> {
        const result = await callMethod(fn, params);
        return (result?.rows ?? []) as DeviceCredentialResponse[];
    }
}

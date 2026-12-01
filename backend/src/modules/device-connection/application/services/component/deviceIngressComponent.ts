import {randomUUID} from 'node:crypto';

import {
    DEVICE_INGRESS_CONNECTION_DISCONNECT_PARAMS_SCHEMA,
    DEVICE_INGRESS_CONNECTION_DISCONNECT_SESSION_PARAMS_SCHEMA,
    DEVICE_INGRESS_CREDENTIAL_CREATE_TOKEN_PARAMS_SCHEMA,
    DEVICE_INGRESS_CREDENTIAL_ID_PARAMS_SCHEMA,
    DEVICE_INGRESS_CREDENTIAL_ROTATE_PARAMS_SCHEMA,
    DEVICE_INGRESS_DESCRIBE,
    DEVICE_INGRESS_ENROLLMENT_TOKEN_CREATE_PARAMS_SCHEMA,
    DEVICE_INGRESS_ENROLLMENT_TOKEN_REVOKE_PARAMS_SCHEMA,
    DEVICE_INGRESS_IDENTITY_CREATE_PARAMS_SCHEMA,
    DEVICE_INGRESS_IDENTITY_GET_PARAMS_SCHEMA,
    DEVICE_INGRESS_IDENTITY_UPDATE_PARAMS_SCHEMA,
    DEVICE_INGRESS_REJECTION_RESOLVE_PARAMS_SCHEMA,
    DEVICE_INGRESS_ROTATION_START_PARAMS_SCHEMA,
    DEVICE_INGRESS_SETUP_BUNDLE_PARAMS_SCHEMA,
    DEVICE_INGRESS_SETUP_PLAN_PARAMS_SCHEMA,
    DEVICE_INGRESS_SETUP_REPORT_APPLY_PARAMS_SCHEMA,
    type DeviceIngressConnectionDisconnectParams,
    type DeviceIngressConnectionDisconnectSessionParams,
    type DeviceIngressCredentialCreateTokenParams,
    type DeviceIngressCredentialIdParams,
    type DeviceIngressCredentialRotateParams,
    type DeviceIngressEnrollmentTokenCreateParams,
    type DeviceIngressEnrollmentTokenRevokeParams,
    type DeviceIngressIdentityCreateParams,
    type DeviceIngressIdentityGetParams,
    type DeviceIngressIdentityState,
    type DeviceIngressIdentityUpdateParams,
    type DeviceIngressRejectionResolveParams,
    type DeviceIngressRotationStartParams,
    type DeviceIngressSetupBundleParams,
    type DeviceIngressSetupPlanParams,
    type DeviceIngressSetupReportApplyParams
} from '@contracts/deviceIngress';
import {
    DeviceIngressConnectionGetParamsSchemaDto,
    DeviceIngressConnectionListParamsSchemaDto,
    DeviceIngressCredentialListExpiringParamsSchemaDto,
    DeviceIngressEmptyParamsSchemaDto,
    DeviceIngressIdentityGetParamsSchemaDto,
    DeviceIngressIdentityListParamsSchemaDto,
    DeviceIngressRejectionListParamsSchemaDto,
    DeviceIngressReleaseContestedIdParamsSchemaDto,
    DeviceIngressRotationListParamsSchemaDto
} from '@contracts/deviceIngress.params.dto';
import {DevicesEventsFacade} from '@modules/devices/public/facade/devices.events.facade';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {IdentityAccessPermissionsFacade} from '@modules/identity-access/public/facade/identityAccess.permissions.facade';
import {Inject, Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {ObservabilityRecorder} from '@platform/observability/services/observabilityRecorder.service';
import Component from '@platform/rpc/component/Component';
import {requireOrganizationId} from '@platform/rpc/scope';
import RpcError from '@platform/rpc/types/RpcError';
import {buildListResponse} from '@platform/rpc/utils/listResponse';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';
import {getLogger} from '@platform/shared/services/logging/logger';

import {releaseDeviceOrganization} from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import {DEVICE_INGRESS_RPC} from '../../../api/dto/deviceConnectionRpc.dto';
import {DEVICE_CONNECTION_CRUD_COMPONENT} from '../../../api/permissions/deviceConnectionRpc.permission';
import {assertIdentityTransition} from '../../utils/deviceConnectionIdentityState.util';
import {
    actorFor,
    assertCertificatePrivateKey,
    assertCertificateProvisioningRequest,
    assertRiskPolicy,
    assertRotationCandidates,
    certificateIdFromBundle,
    certificateRequiresClientKeyFromBundle,
    DEVICE_INGRESS_COLLECTION,
    DEVICE_INGRESS_DEPS,
    identityEnableConflict,
    rotationJobConflict,
    setupSessionExpired,
    usesCertificateProvisioning
} from '../../utils/deviceConnectionIngressComponent.util';
import {ROTATION_JOB_CANCELLABLE_STATES} from '../../utils/deviceConnectionRotationJobState.util';
import {
    availableAuthMethods,
    deviceKeysChecked
} from '../../utils/deviceIngress/authMethods';
import {
    getConfigTemplate,
    listConfigTemplates
} from '../../utils/deviceIngress/configTemplates';
import {
    riskForIngress,
    riskMatchesIngress
} from '../../utils/deviceIngress/riskPolicy';
import {attachCertificateInstallMaterial} from '../../utils/deviceIngress/setupInstallBundle';
import {logDeviceIngressAudit} from '../deviceIngress/audit';
import {createCertificateCredential} from '../deviceIngress/certificateCredentials';
import {ConnectionRegistry} from '../deviceIngress/connectionRegistry';
import {DeviceTrustCache} from '../deviceIngress/deviceTrustCache';
import {createEnrollmentToken} from '../deviceIngress/enrollmentTokens';
import {
    recordCertificateBindingMetric,
    recordProvisioningSessionMetric,
    recordTokenRotationMetric
} from '../deviceIngress/metrics';
import {createSetupPlan} from '../deviceIngress/provisioningPlan';
import {requirePublicWsBaseUrl} from '../deviceIngress/publicWsBaseUrl';
import {enforceDeviceIngressRateLimit} from '../deviceIngress/rateLimits';
import {resolveRejection} from '../deviceIngress/rejections';
import {SessionProof} from '../deviceIngress/sessionProof';
import {
    createTokenCredential,
    rotateTokenCredential,
    TokenCredentials
} from '../deviceIngress/tokenCredentials';

import type {Caller} from '@platform/rpc/Caller';
import type {
    DeviceIngressCertificateExport,
    DeviceIngressDeps
} from '../../types/component/deviceConnectionDeviceIngressComponent.types';
import type {DeviceIngressAuditKind} from '../../types/deviceIngress/deviceConnectionAudit.types';
import type {DeviceIngressSetupSession} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {RotationCandidate} from '../../types/deviceIngress/deviceConnectionRotationJobRepository.types';
import type {CertificateInstallMaterial} from '../../types/deviceIngress/deviceConnectionSetupInstallBundle.types';

const IDENTITY_ENABLE_FROM_STATES: readonly DeviceIngressIdentityState[] = [
    'pending',
    'disabled'
];

@Injectable()
export class DeviceIngressComponent extends Component {
    private readonly ingressLogger = getLogger('device-ingress-component');

    constructor(
        private readonly connectionRegistry: ConnectionRegistry,
        private readonly sessionProof: SessionProof,
        private readonly tokenCredentials: TokenCredentials,
        private readonly trustCache: DeviceTrustCache,
        @Inject(DEVICE_INGRESS_DEPS) private readonly deps: DeviceIngressDeps,
        private readonly identityAccessPermissions: IdentityAccessPermissionsFacade,
        private readonly devicesEvents: DevicesEventsFacade,
        private readonly recorder: ObservabilityRecorder
    ) {
        super('deviceIngress', {
            set_config_methods: false,
            auto_apply_config: false,
            viewer_visible: false
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.Describe)
    @Component.NoPermissions
    describe() {
        return DEVICE_INGRESS_DESCRIBE;
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.ProfileList, {
        params: DeviceIngressEmptyParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    listProfiles(_params: DeviceIngressEmptyParamsSchemaDto) {
        return {items: listConfigTemplates()};
    }

    // Accepted auth methods; certificate is always false (stock Shelly WS has no client cert)
    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.AuthMethods, {
        params: DeviceIngressEmptyParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    authMethods(_params: DeviceIngressEmptyParamsSchemaDto) {
        return {
            ...availableAuthMethods(tuning.deviceIngress.enforcementMode),
            keysChecked: deviceKeysChecked({
                enabled: tuning.deviceIngress.enabled,
                enforcementMode: tuning.deviceIngress.enforcementMode
            })
        };
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.IdentityCreate)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    @Component.RateLimit('expensive')
    async createIdentity(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Identity.Create');
        const p = validateOrThrow<DeviceIngressIdentityCreateParams>(
            params,
            DEVICE_INGRESS_IDENTITY_CREATE_PARAMS_SCHEMA
        );
        assertRiskPolicy(p);
        const identity = await this.deps.repository.createIdentity({
            organizationId: requireOrganizationId(sender),
            ...p
        });
        await this.audit(sender, 'identity_created', identity.id, {
            securityModel: identity.securityModel,
            transport: identity.transport,
            riskLevel: identity.riskLevel,
            subjectType: identity.subjectType
        });
        return identity;
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.IdentityGet, {
        params: DeviceIngressIdentityGetParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async getIdentity(
        p: DeviceIngressIdentityGetParamsSchemaDto,
        sender: Caller
    ) {
        const identity = await this.deps.repository.getIdentity({
            organizationId: requireOrganizationId(sender),
            id: p.id
        });
        if (!identity)
            throw DomainError.notFound('deviceIngress.identity', p.id);
        return identity;
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.IdentityUpdate)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async updateIdentity(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Identity.Update');
        const p = validateOrThrow<DeviceIngressIdentityUpdateParams>(
            params,
            DEVICE_INGRESS_IDENTITY_UPDATE_PARAMS_SCHEMA
        );
        const identity = await this.deps.repository.updateIdentity({
            organizationId: requireOrganizationId(sender),
            id: p.id,
            displayName: p.displayName,
            expectedExternalId: p.expectedExternalId
        });
        if (!identity)
            throw DomainError.notFound('deviceIngress.identity', p.id);
        await this.audit(sender, 'identity_updated', identity.id, {
            securityModel: identity.securityModel,
            transport: identity.transport,
            riskLevel: identity.riskLevel
        });
        return identity;
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.IdentityEnable)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async enableIdentity(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Identity.Enable');
        const p = validateOrThrow<DeviceIngressIdentityGetParams>(
            params,
            DEVICE_INGRESS_IDENTITY_GET_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        const current = await this.deps.repository.getIdentity({
            organizationId,
            id: p.id
        });
        if (!current)
            throw DomainError.notFound('deviceIngress.identity', p.id);
        if (current.status === 'active') {
            return {success: true, identity: current};
        }
        if (!IDENTITY_ENABLE_FROM_STATES.includes(current.status)) {
            throw identityEnableConflict(p.id, current.status);
        }
        assertIdentityTransition({from: current.status, to: 'active'});
        const identity = await this.deps.repository.updateIdentityStatusFrom({
            organizationId,
            id: p.id,
            from: current.status,
            to: 'active'
        });
        // A null row means the status moved after we read it; never retry blindly.
        if (!identity) throw identityEnableConflict(p.id, current.status);
        await this.trustCache.invalidateIdentity(identity.id);
        await this.audit(sender, 'identity_enabled', identity.id, {
            previousStatus: current.status,
            status: identity.status
        });
        return {success: true, identity};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.IdentityDisable)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async disableIdentity(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Identity.Disable');
        const p = validateOrThrow<DeviceIngressIdentityGetParams>(
            params,
            DEVICE_INGRESS_IDENTITY_GET_PARAMS_SCHEMA
        );
        const identity = await this.deps.repository.updateIdentityStatus({
            organizationId: requireOrganizationId(sender),
            id: p.id,
            status: 'disabled'
        });
        if (!identity)
            throw DomainError.notFound('deviceIngress.identity', p.id);
        await this.trustCache.invalidateIdentity(identity.id);
        this.connectionRegistry.closeIdentityConnections(
            p.id,
            'identity_disabled'
        );
        await this.audit(sender, 'identity_disabled', identity.id, {
            status: identity.status
        });
        return {success: true, identity};
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.IdentityList, {
        params: DeviceIngressIdentityListParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async listIdentities(
        p: DeviceIngressIdentityListParamsSchemaDto,
        sender: Caller
    ) {
        const page = await this.deps.repository.listIdentities({
            organizationId: requireOrganizationId(sender),
            status: p.status,
            securityModel: p.securityModel,
            transport: p.transport,
            limit: p.limit ?? DeviceIngressComponent.defaultListLimit(),
            offset: p.offset ?? 0
        });
        return buildListResponse(
            page.items,
            page.total,
            p.limit ?? DeviceIngressComponent.defaultListLimit(),
            p.offset ?? 0
        );
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.CredentialCreateToken)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    @Component.RateLimit('expensive')
    async createToken(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Credential.CreateToken');
        const p = validateOrThrow<DeviceIngressCredentialCreateTokenParams>(
            params,
            DEVICE_INGRESS_CREDENTIAL_CREATE_TOKEN_PARAMS_SCHEMA
        );
        const orgId = requireOrganizationId(sender);
        await this.requireIdentity(orgId, p.identityId);
        const credential = await createTokenCredential({
            organizationId: orgId,
            identityId: p.identityId,
            validityDays: p.validityDays,
            repository: this.deps.repository
        });
        await this.trustCache.invalidateIdentity(p.identityId);
        recordTokenRotationMetric('created', this.recorder);
        await this.audit(sender, 'credential_created', credential.id, {
            identityId: credential.identityId,
            credentialType: credential.credentialType,
            state: credential.state
        });
        return credential;
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.EnrollmentTokenCreate)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    @Component.RateLimit('expensive')
    async mintEnrollmentToken(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'EnrollmentToken.Create');
        const p = validateOrThrow<DeviceIngressEnrollmentTokenCreateParams>(
            params,
            DEVICE_INGRESS_ENROLLMENT_TOKEN_CREATE_PARAMS_SCHEMA
        );
        DeviceIngressComponent.assertEnrollmentLimits(p);
        const created = await createEnrollmentToken({
            organizationId: requireOrganizationId(sender),
            validityMinutes: p.validityMinutes,
            maxUses: p.maxUses ?? 1,
            preferredProfileId: p.preferredProfileId ?? null,
            createdBy: actorFor(sender),
            repository: this.deps.repository
        });
        await this.audit(sender, 'enrollment_token_created', created.token.id, {
            maxUses: created.token.maxUses,
            notAfter: created.token.notAfter,
            preferredProfileId: created.token.preferredProfileId
        });
        return {
            url: created.url,
            tokenOnce: created.tokenOnce,
            expiresAt: created.token.notAfter
        };
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.EnrollmentTokenList, {
        params: DeviceIngressEmptyParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async listEnrollmentTokens(
        _params: DeviceIngressEmptyParamsSchemaDto,
        sender: Caller
    ) {
        const items = await this.deps.repository.listEnrollmentTokens({
            organizationId: requireOrganizationId(sender)
        });
        return {items};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.EnrollmentTokenRevoke)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    @Component.RateLimit('expensive')
    async revokeEnrollmentToken(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'EnrollmentToken.Revoke');
        const p = validateOrThrow<DeviceIngressEnrollmentTokenRevokeParams>(
            params,
            DEVICE_INGRESS_ENROLLMENT_TOKEN_REVOKE_PARAMS_SCHEMA
        );
        const token = await this.deps.repository.revokeEnrollmentToken({
            organizationId: requireOrganizationId(sender),
            id: p.id
        });
        if (!token) {
            throw DomainError.notFound('deviceIngress.enrollmentToken', p.id);
        }
        await this.audit(sender, 'enrollment_token_revoked', token.id, {});
        return {success: true};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.CredentialRotate)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    @Component.RateLimit('expensive')
    async rotateCredential(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Credential.Rotate');
        const p = validateOrThrow<DeviceIngressCredentialRotateParams>(
            params,
            DEVICE_INGRESS_CREDENTIAL_ROTATE_PARAMS_SCHEMA
        );
        const orgId = requireOrganizationId(sender);
        await this.requireIdentity(orgId, p.identityId);
        if (p.credentialType === 'token') {
            const credential = await rotateTokenCredential({
                organizationId: orgId,
                params: p,
                repository: this.deps.repository
            });
            await this.trustCache.invalidateIdentity(credential.identityId);
            recordTokenRotationMetric('rotated', this.recorder);
            await this.audit(sender, 'credential_rotated', credential.id, {
                identityId: credential.identityId,
                credentialType: credential.credentialType,
                state: credential.state
            });
            return credential;
        }
        const credential = await this.rotateCertificate(orgId, p);
        await this.trustCache.invalidateIdentity(credential.identityId);
        recordCertificateBindingMetric('rotated', this.recorder);
        await this.audit(sender, 'credential_rotated', credential.id, {
            identityId: credential.identityId,
            credentialType: credential.credentialType,
            state: credential.state
        });
        return credential;
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.CredentialFinalizeRotation)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async finalizeRotation(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Credential.FinalizeRotation');
        const p = validateOrThrow<DeviceIngressCredentialIdParams>(
            params,
            DEVICE_INGRESS_CREDENTIAL_ID_PARAMS_SCHEMA
        );
        const orgId = requireOrganizationId(sender);
        const credential =
            await this.tokenCredentials.finalizeCredentialRotation({
                organizationId: orgId,
                params: p,
                repository: this.deps.repository
            });
        recordTokenRotationMetric('finalized', this.recorder);
        await this.audit(sender, 'credential_finalized', credential.id, {
            identityId: credential.identityId,
            credentialType: credential.credentialType
        });
        return {success: true, credential};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.CredentialCancelRotation)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async cancelRotation(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Credential.CancelRotation');
        const p = validateOrThrow<DeviceIngressCredentialIdParams>(
            params,
            DEVICE_INGRESS_CREDENTIAL_ID_PARAMS_SCHEMA
        );
        const credential = await this.tokenCredentials.cancelCredentialRotation(
            {
                organizationId: requireOrganizationId(sender),
                params: p,
                repository: this.deps.repository
            }
        );
        recordTokenRotationMetric('cancelled', this.recorder);
        await this.audit(sender, 'credential_cancelled', credential.id, {
            identityId: credential.identityId,
            credentialType: credential.credentialType
        });
        return {success: true, credential};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.CredentialRevoke)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async revokeCredential(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Credential.Revoke');
        const p = validateOrThrow<DeviceIngressCredentialIdParams>(
            params,
            DEVICE_INGRESS_CREDENTIAL_ID_PARAMS_SCHEMA
        );
        const credential = await this.tokenCredentials.revokeCredential({
            organizationId: requireOrganizationId(sender),
            params: p,
            repository: this.deps.repository
        });
        recordTokenRotationMetric('revoked', this.recorder);
        await this.audit(sender, 'credential_revoked', credential.id, {
            identityId: credential.identityId,
            credentialType: credential.credentialType
        });
        return {success: true, credential};
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.CredentialListExpiring, {
        params: DeviceIngressCredentialListExpiringParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async listExpiringCredentials(
        p: DeviceIngressCredentialListExpiringParamsSchemaDto,
        sender: Caller
    ) {
        const limit = p.limit ?? DeviceIngressComponent.defaultListLimit();
        const offset = p.offset ?? 0;
        const page = await this.deps.repository.listExpiringCredentials({
            organizationId: requireOrganizationId(sender),
            withinDays: p.days ?? tuning.deviceIngress.credentialExpiryWarnDays,
            limit,
            offset
        });
        return buildListResponse(page.items, page.total, limit, offset);
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.ConnectionList, {
        params: DeviceIngressConnectionListParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async listConnections(
        p: DeviceIngressConnectionListParamsSchemaDto,
        sender: Caller
    ) {
        const limit = p.limit ?? DeviceIngressComponent.defaultListLimit();
        const offset = p.offset ?? 0;
        const page = await this.deps.repository.listConnections({
            organizationId: requireOrganizationId(sender),
            identityId: p.identityId,
            result: p.result,
            limit,
            offset
        });
        return buildListResponse(page.items, page.total, limit, offset);
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.ConnectionGet, {
        params: DeviceIngressConnectionGetParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async getConnection(
        p: DeviceIngressConnectionGetParamsSchemaDto,
        sender: Caller
    ) {
        const connection = await this.deps.repository.getConnection({
            organizationId: requireOrganizationId(sender),
            id: p.id
        });
        if (!connection) {
            throw DomainError.notFound('deviceIngress.connection', p.id);
        }
        return connection;
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.ConnectionDisconnect)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async disconnectConnection(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Connection.Disconnect');
        const p = validateOrThrow<DeviceIngressConnectionDisconnectParams>(
            params,
            DEVICE_INGRESS_CONNECTION_DISCONNECT_PARAMS_SCHEMA
        );
        const reason = p.reason ?? 'operator_disconnect';
        // Verify the caller's org owns the connection first; closeConnection is registry-wide
        const connection =
            await this.deps.repository.markConnectionDisconnected({
                organizationId: requireOrganizationId(sender),
                id: p.id,
                reason
            });
        if (!connection) {
            throw DomainError.notFound('deviceIngress.connection', p.id);
        }
        this.connectionRegistry.closeConnection(p.id, reason);
        await this.audit(sender, 'connection_disconnected', connection.id, {
            reason,
            identityId: connection.identityId
        });
        return {success: true, connection};
    }

    // Relief for a device locked out by an unproven socket: no stored row, find by device id
    @Component.Expose(DEVICE_INGRESS_RPC.method.ConnectionDisconnectSession)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async disconnectDeviceSession(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Connection.DisconnectSession');
        const p =
            validateOrThrow<DeviceIngressConnectionDisconnectSessionParams>(
                params,
                DEVICE_INGRESS_CONNECTION_DISCONNECT_SESSION_PARAMS_SCHEMA
            );
        const organizationId = requireOrganizationId(sender);
        if (this.devicesEvents.getDeviceOrg(p.shellyID) !== organizationId) {
            throw DomainError.notFound('device', p.shellyID);
        }
        const reason = p.reason ?? 'operator_disconnect';
        const closed = this.sessionProof.hasLiveSession(p.shellyID);
        await this.runEveryStep([
            () =>
                this.devicesEvents.publishDeviceSessionClose(
                    p.shellyID,
                    organizationId
                ),
            () =>
                this.audit(sender, 'connection_disconnected', p.shellyID, {
                    reason,
                    shellyID: p.shellyID,
                    closed
                }),
            () => this.sessionProof.closeDeviceSession(p.shellyID, reason)
        ]);
        return {success: true};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.ConnectionReleaseContestedId, {
        params: DeviceIngressReleaseContestedIdParamsSchemaDto
    })
    @Component.CheckPermissions(identityAccess.canUsePlatformAdmin)
    async releaseContestedId(
        p: DeviceIngressReleaseContestedIdParamsSchemaDto,
        sender: Caller
    ) {
        const previous = await releaseDeviceOrganization(p.shellyID);
        if (!previous) throw DomainError.notFound('device', p.shellyID);
        this.devicesEvents.unbindDeviceFromOrganization(p.shellyID, previous);
        await this.runEveryStep([
            () =>
                logDeviceIngressAudit({
                    kind: 'connection_disconnected',
                    organizationId: previous,
                    actor: actorFor(sender),
                    subjectId: p.shellyID,
                    details: {
                        reason: 'contested_id_released',
                        shellyID: p.shellyID
                    }
                }),
            () =>
                this.sessionProof.closeDeviceSession(
                    p.shellyID,
                    'contested_id_released'
                )
        ]);
        return {success: true};
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.RejectionList, {
        params: DeviceIngressRejectionListParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async listRejections(
        p: DeviceIngressRejectionListParamsSchemaDto,
        sender: Caller
    ) {
        const limit = p.limit ?? DeviceIngressComponent.defaultListLimit();
        const offset = p.offset ?? 0;
        const page = await this.deps.repository.listRejections({
            organizationId: requireOrganizationId(sender),
            severity: p.severity,
            reasonCode: p.reasonCode,
            limit,
            offset
        });
        return buildListResponse(page.items, page.total, limit, offset);
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.RejectionResolve)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async resolveRejection(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Rejection.Resolve');
        const p = validateOrThrow<DeviceIngressRejectionResolveParams>(
            params,
            DEVICE_INGRESS_REJECTION_RESOLVE_PARAMS_SCHEMA
        );
        const resolvedBy = sender.getUser()?.username ?? 'unknown';
        const rejection = await resolveRejection({
            organizationId: requireOrganizationId(sender),
            params: p,
            actor: resolvedBy,
            repository: this.deps.repository
        });
        await this.audit(sender, 'rejection_resolved', rejection.id, {
            reasonCode: rejection.reasonCode
        });
        return {success: true, rejection};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.SetupPlan)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    @Component.RateLimit('expensive')
    async planSetup(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Setup.Plan');
        const p = validateOrThrow<DeviceIngressSetupPlanParams>(
            params,
            DEVICE_INGRESS_SETUP_PLAN_PARAMS_SCHEMA
        );
        const setup = await this.withResolvedCertificate(p, sender);
        const plan = await createSetupPlan({
            organizationId: requireOrganizationId(sender),
            params: setup.params,
            repository: this.deps.repository,
            certificateCredentials: this.deps.certificateCredentials,
            certificateInstallMaterial: setup.certificateInstallMaterial
        });
        recordProvisioningSessionMetric(
            {outcome: 'planned', profile: plan.profile.id},
            this.recorder
        );
        if (plan.credential?.credentialType === 'certificate') {
            recordCertificateBindingMetric('created', this.recorder);
        }
        await this.audit(sender, 'setup_plan_created', plan.sessionId, {
            identityId: plan.identity.id,
            profileId: plan.profile.id,
            securityModel: plan.profile.securityModel,
            transport: plan.profile.transport
        });
        return plan;
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.SetupBundle)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async setupBundle(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Setup.Bundle');
        const p = validateOrThrow<DeviceIngressSetupBundleParams>(
            params,
            DEVICE_INGRESS_SETUP_BUNDLE_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        await this.assertCanFetchSetupBundle({
            organizationId,
            sessionId: p.sessionId,
            sender
        });
        const session = await this.deps.repository.fetchSetupBundle({
            organizationId,
            sessionId: p.sessionId,
            maxFetches: tuning.deviceIngress.provisioningMaxBundleFetches
        });
        if (!session) {
            throw DomainError.notFound(
                'deviceIngress.setupSession',
                p.sessionId
            );
        }
        const enrichedSession = await this.withSetupInstallMaterial(
            session,
            sender
        );
        await this.audit(sender, 'setup_bundle_fetched', session.id, {
            profileId: session.profileId,
            fetchCount: session.bundleFetchCount
        });
        return enrichedSession;
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.SetupReportApply)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async reportSetupApply(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Setup.ReportApply');
        const p = validateOrThrow<DeviceIngressSetupReportApplyParams>(
            params,
            DEVICE_INGRESS_SETUP_REPORT_APPLY_PARAMS_SCHEMA
        );
        const session = await this.deps.repository.reportSetupApply({
            organizationId: requireOrganizationId(sender),
            sessionId: p.sessionId,
            status: p.status,
            applyMethod: p.applyMethod,
            errorCode: p.errorCode,
            errorMessage: p.errorMessage
        });
        if (!session) {
            throw DomainError.notFound(
                'deviceIngress.setupSession',
                p.sessionId
            );
        }
        recordProvisioningSessionMetric(
            {outcome: session.status, profile: session.profileId},
            this.recorder
        );
        await this.audit(sender, 'setup_apply_reported', session.id, {
            profileId: session.profileId,
            status: session.status,
            applyMethod: session.applyMethod
        });
        return {success: true, session};
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.RotationStart)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    @Component.RateLimit('expensive')
    async startRotation(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Rotation.Start');
        const p = validateOrThrow<DeviceIngressRotationStartParams>(
            params,
            DEVICE_INGRESS_ROTATION_START_PARAMS_SCHEMA
        );
        // The validator ignores the schema's uniqueItems, and a repeat id would open two jobs
        const identityIds = [...new Set(p.identityIds)];
        if (identityIds.length > tuning.deviceIngress.rotationBatchMax) {
            throw DomainError.invalidParams(
                `at most ${tuning.deviceIngress.rotationBatchMax} identities per batch`
            );
        }
        // Every job hands the device a new address; fail at the operator, not once per minted key
        requirePublicWsBaseUrl();
        const organizationId = requireOrganizationId(sender);
        const candidates = await this.deps.rotationJobs.findRotationCandidates({
            organizationId,
            identityIds
        });
        assertRotationCandidates(candidates);
        const batchId = randomUUID();
        const jobs = await this.deps.rotationJobs.createRotationBatch({
            organizationId,
            batchId,
            createdBy: actorFor(sender),
            jobs: candidates.map((c) => ({
                identityId: c.identityId,
                oldCredentialId: c.activeTokenCredentialId as string
            }))
        });
        await this.audit(sender, 'rotation_batch_started', batchId, {
            identityIds,
            jobCount: jobs.length
        });
        return {batchId, jobs};
    }

    @Component.NoAudit
    @Component.Expose(DEVICE_INGRESS_RPC.method.RotationList, {
        params: DeviceIngressRotationListParamsSchemaDto
    })
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'read',
        DEVICE_INGRESS_COLLECTION
    )
    async listRotation(
        p: DeviceIngressRotationListParamsSchemaDto,
        sender: Caller
    ) {
        const limit = p.limit ?? DeviceIngressComponent.defaultListLimit();
        const offset = p.offset ?? 0;
        const page = await this.deps.rotationJobs.listJobs({
            organizationId: requireOrganizationId(sender),
            batchId: p.batchId,
            state: p.state,
            limit,
            offset
        });
        return buildListResponse(page.items, page.total, limit, offset);
    }

    @Component.Expose(DEVICE_INGRESS_RPC.method.RotationCancel)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'update',
        DEVICE_INGRESS_COLLECTION
    )
    async cancelRotationJob(params: unknown, sender: Caller) {
        await this.limitMutation(sender, 'Rotation.Cancel');
        const p = validateOrThrow<DeviceIngressIdentityGetParams>(
            params,
            DEVICE_INGRESS_IDENTITY_GET_PARAMS_SCHEMA
        );
        const organizationId = requireOrganizationId(sender);
        const job = await this.deps.rotationJobs.getJob({
            organizationId,
            id: p.id
        });
        if (!job) throw DomainError.notFound('deviceIngress.rotationJob', p.id);
        if (!ROTATION_JOB_CANCELLABLE_STATES.includes(job.state)) {
            throw rotationJobConflict(p.id, job.state);
        }
        // One statement owns both rows: a job that moved first leaves the key live.
        const cancelled = await this.deps.rotationJobs.settleJobRevokingKey({
            jobId: job.id,
            newCredentialId: job.newCredentialId,
            from: ROTATION_JOB_CANCELLABLE_STATES,
            to: 'cancelled',
            errorCode: 'cancelled_by_operator'
        });
        if (!cancelled) throw rotationJobConflict(p.id, job.state);
        if (job.newCredentialId) {
            await this.trustCache.invalidateCredential({
                credentialId: job.newCredentialId,
                identityId: job.identityId
            });
            this.connectionRegistry.closeCredentialConnections(
                job.newCredentialId,
                'credential_rotation_cancelled'
            );
        }
        await this.trustCache.invalidateIdentity(job.identityId);
        await this.audit(sender, 'rotation_job_state_changed', job.identityId, {
            jobId: job.id,
            batchId: job.batchId,
            from: job.state,
            to: 'cancelled'
        });
        return {success: true, job: cancelled};
    }

    private async requireIdentity(organizationId: string, id: string) {
        const identity = await this.deps.repository.getIdentity({
            organizationId,
            id
        });
        if (!identity) throw DomainError.notFound('deviceIngress.identity', id);
        return identity;
    }

    private async limitMutation(sender: Caller, scope: string): Promise<void> {
        await enforceDeviceIngressRateLimit({
            scope,
            actor: actorFor(sender),
            capacityPerMinute: tuning.deviceIngress.mutationsPerActorPerMinute
        });
    }

    private async audit(
        sender: Caller,
        kind: DeviceIngressAuditKind,
        subjectId: string,
        details: Record<string, unknown>
    ): Promise<void> {
        await logDeviceIngressAudit({
            kind,
            organizationId: requireOrganizationId(sender),
            actor: actorFor(sender),
            subjectId,
            details
        });
    }

    private async rotateCertificate(
        organizationId: string,
        params: DeviceIngressCredentialRotateParams
    ) {
        if (!params.certificateId) {
            throw DomainError.invalidParams('certificateId is required');
        }
        return createCertificateCredential({
            organizationId,
            identityId: params.identityId,
            state: 'pending',
            certificateId: params.certificateId
        });
    }

    private async withResolvedCertificate(
        params: DeviceIngressSetupPlanParams,
        sender: Caller
    ): Promise<{
        params: DeviceIngressSetupPlanParams;
        certificateInstallMaterial?: CertificateInstallMaterial;
    }> {
        assertCertificateProvisioningRequest(params);
        if (!usesCertificateProvisioning(params)) return {params};
        DeviceIngressComponent.assertCanManageCertificateSetup(
            sender,
            this.identityAccessPermissions
        );
        const source = await this.resolveCertificateSource(params, sender);
        return {
            params: source.params,
            certificateInstallMaterial: await this.certificateInstallMaterial({
                certificateId: source.certificateId,
                sender,
                requireClientKey: source.requireClientKey
            })
        };
    }

    // requireClientKey only when FM generated the key pair; an imported or CSR cert needs none
    private async resolveCertificateSource(
        params: DeviceIngressSetupPlanParams,
        sender: Caller
    ): Promise<{
        params: DeviceIngressSetupPlanParams;
        certificateId: string;
        requireClientKey: boolean;
    }> {
        if (params.certificateId) {
            return {
                params,
                certificateId: params.certificateId,
                requireClientKey: false
            };
        }
        if (params.certificateCsrPem) {
            const certificate = await this.deps.certificates.signCsr(
                {
                    csrPem: params.certificateCsrPem,
                    validityDays: params.certificateValidityDays,
                    name: params.certificateName
                },
                sender
            );
            return {
                params: {...params, certificateId: certificate.id},
                certificateId: certificate.id,
                requireClientKey: false
            };
        }
        if (!tuning.deviceIngress.provisioningAllowFmIssuedPrivateKey) {
            throw DomainError.invalidParams(
                'FM-issued certificate provisioning is disabled'
            );
        }
        const certificate =
            await this.deps.certificates.issueProvisioningDeviceCert(
                {
                    shellyId: params.reportedExternalId,
                    validityDays: params.certificateValidityDays,
                    name: params.certificateName
                },
                sender
            );
        return {
            params: {...params, certificateId: certificate.id},
            certificateId: certificate.id,
            requireClientKey: true
        };
    }

    private async withSetupInstallMaterial(
        session: DeviceIngressSetupSession,
        sender: Caller
    ): Promise<DeviceIngressSetupSession> {
        const certificateId = certificateIdFromBundle(session.bundle);
        if (!certificateId) return session;
        DeviceIngressComponent.assertCanManageCertificateSetup(
            sender,
            this.identityAccessPermissions
        );
        const material = await this.certificateInstallMaterial({
            certificateId,
            sender,
            requireClientKey: certificateRequiresClientKeyFromBundle(
                session.bundle
            )
        });
        return {
            ...session,
            bundle: attachCertificateInstallMaterial(session.bundle, material)
        };
    }

    private async assertCanFetchSetupBundle(input: {
        organizationId: string;
        sessionId: string;
        sender: Caller;
    }): Promise<void> {
        const session = await this.deps.repository.getSetupSession({
            organizationId: input.organizationId,
            sessionId: input.sessionId
        });
        if (!session || setupSessionExpired(session)) return;
        if (certificateIdFromBundle(session.bundle)) {
            DeviceIngressComponent.assertCanManageCertificateSetup(
                input.sender,
                this.identityAccessPermissions
            );
        }
    }

    private async certificateInstallMaterial(input: {
        certificateId: string;
        sender: Caller;
        requireClientKey: boolean;
    }): Promise<CertificateInstallMaterial> {
        const certificate = await this.deps.certificates.export(
            {id: input.certificateId, includePrivateKey: true},
            input.sender
        );
        assertCertificatePrivateKey(certificate, input);
        return {
            certificateId: input.certificateId,
            userCaPem: this.deps.readUserCaPem(),
            clientCertPem: certificate.pem,
            clientKeyPem: certificate.privateKeyPem,
            requiresClientKey: input.requireClientKey
        };
    }

    // Every step runs even if an earlier one throws; the first error goes to the caller.
    private async runEveryStep(
        steps: ReadonlyArray<() => unknown>
    ): Promise<void> {
        let first: unknown;
        let failed = false;
        for (const step of steps) {
            try {
                await step();
            } catch (err) {
                this.ingressLogger.warn('disconnect step failed', {err});
                if (!failed) {
                    failed = true;
                    first = err;
                }
            }
        }
        if (failed) throw first;
    }

    private static assertCanManageCertificateSetup(
        sender: Caller,
        identityAccessPermissions: IdentityAccessPermissionsFacade
    ): void {
        if (!identityAccessPermissions.canManageAuthz(sender))
            throw RpcError.Unauthorized();
    }

    // Static schema bounds are the ceiling; deployment can tighten via env.
    private static assertEnrollmentLimits(
        p: DeviceIngressEnrollmentTokenCreateParams
    ): void {
        if (
            p.validityMinutes >
            tuning.deviceIngress.enrollmentMaxValidityMinutes
        ) {
            throw DomainError.invalidParams(
                'validityMinutes exceeds the configured maximum'
            );
        }
        if ((p.maxUses ?? 1) > tuning.deviceIngress.enrollmentMaxUses) {
            throw DomainError.invalidParams(
                'maxUses exceeds the configured maximum'
            );
        }
    }

    private static defaultListLimit(): number {
        return tuning.deviceIngress.listLimit;
    }
}

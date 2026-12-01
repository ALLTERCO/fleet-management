// Identity admin RPCs: signing-key rotation, IdP CRUD, SCIM toggle.

import {randomBytes} from 'node:crypto';

import {Injectable} from '@nestjs/common';

import {envStr} from '../../../../../platform/config/envReader';
import Component from '../../../../../platform/rpc/component/Component';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    IDENTITY_ADD_OIDC_IDP_SCHEMA,
    IDENTITY_DESCRIBE,
    type IdentityAddOidcIdpParams
} from '../../../../../types/api/identity';
import {
    IdentityDeleteIdpSchemaDto,
    IdentityGetJwtIntentSchemaDto,
    IdentityGetScimSchemaDto,
    IdentityGetSmtpSettingsSchemaDto,
    IdentityListIdpsSchemaDto,
    IdentityRotateSchemaDto,
    IdentitySetScimSchemaDto,
    IdentitySetSmtpSettingsSchemaDto,
    IdentityTestSmtpSettingsSchemaDto
} from '../../../../../types/api/identity.params.dto';
import {canUsePlatformAdmin} from '../../utils/authz/evaluator';
import {
    ZITADEL_ACTION_BINDINGS,
    ZITADEL_TARGET_SUFFIXES
} from '../../utils/zitadelActions/eventNames';
import {ZitadelService} from '../zitadel/ZitadelService';
import {RuntimeKeys} from '../zitadelActions/runtimeKeys';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

function projectName(): string {
    return envStr('ZITADEL_PROJECT_NAME', 'fleet-management');
}

function gdprTargetName(): string {
    return `${projectName()}${ZITADEL_TARGET_SUFFIXES.userRemoved}`;
}

function grantTargetName(): string {
    return `${projectName()}${ZITADEL_TARGET_SUFFIXES.grantRemoved}`;
}

function gdprWebhookEndpoint(): string {
    return envStr(
        'FM_GDPR_WEBHOOK_ENDPOINT',
        'http://fleet-manager:7011/api/zitadel/actions/user-removed'
    );
}

function grantWebhookEndpoint(): string {
    return envStr(
        'FM_GRANT_WEBHOOK_ENDPOINT',
        'http://fleet-manager:7011/api/zitadel/actions/grant-removed'
    );
}

function actionWebhookTimeout(): string {
    return envStr('FM_ACTION_WEBHOOK_TIMEOUT', '5s');
}

@Injectable()
export default class IdentityComponent extends Component {
    constructor(
        private readonly runtimeKeys: RuntimeKeys,
        private readonly zitadelService: ZitadelService
    ) {
        super('identity', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    // Permission checks: Component runs each one with the component as `this`.
    private static canUsePlatformAdmin(
        this: IdentityComponent,
        sender: Caller
    ): boolean {
        return canUsePlatformAdmin(sender);
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return IDENTITY_DESCRIBE;
    }

    @Component.Expose('RotateActionSigningKeys', {
        params: IdentityRotateSchemaDto
    })
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async rotateActionSigningKeys(_params: IdentityRotateSchemaDto) {
        const gdprName = gdprTargetName();
        const grantName = grantTargetName();

        // Snapshot existing targets by canonical name; delete all by id post-swap.
        const oldGdprs =
            await this.zitadelService.searchAllActionTargets(gdprName);
        const oldGrants =
            await this.zitadelService.searchAllActionTargets(grantName);

        // Canonical name; Zitadel allows duplicate names during the swap.
        const newGdpr = await this.zitadelService.createActionTarget({
            name: gdprName,
            endpoint: gdprWebhookEndpoint(),
            timeout: actionWebhookTimeout()
        });
        const newGrant = await this.zitadelService.createActionTarget({
            name: grantName,
            endpoint: grantWebhookEndpoint(),
            timeout: actionWebhookTimeout()
        });

        // Persist BEFORE rebinding so a failed write leaves the old flow intact.
        const rotatedAt = new Date().toISOString();
        await this.runtimeKeys.rotateKeys({
            grantSigningKey: newGrant.signingKey,
            gdprSigningKey: newGdpr.signingKey,
            rotatedAt
        });

        const targetIds = {
            userRemoved: newGdpr.id,
            grantRemoved: newGrant.id
        };
        // FM dual-key verifier covers the brief swap window.
        for (const binding of ZITADEL_ACTION_BINDINGS) {
            await this.zitadelService.bindEventExecution(
                binding.event,
                targetIds[binding.target]
            );
        }

        // Best-effort cleanup; new bindings already won.
        const stale = [
            ...oldGdprs.filter((t) => t.id !== newGdpr.id),
            ...oldGrants.filter((t) => t.id !== newGrant.id)
        ];
        for (const t of stale) {
            try {
                await this.zitadelService.deleteActionTarget(t.id);
            } catch {
                // Operator can prune later.
            }
        }

        return {
            gdprTargetId: newGdpr.id,
            grantTargetId: newGrant.id,
            rotatedAt,
            correlationId: randomBytes(8).toString('hex')
        };
    }

    @Component.Expose('ListIdentityProviders', {
        params: IdentityListIdpsSchemaDto
    })
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async listIdentityProviders(_params: IdentityListIdpsSchemaDto) {
        return await this.zitadelService.listIdentityProviders();
    }

    @Component.Expose('AddOidcProvider')
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async addOidcIdentityProvider(params: unknown) {
        const v = validateOrThrow<IdentityAddOidcIdpParams>(
            params,
            IDENTITY_ADD_OIDC_IDP_SCHEMA
        );
        await this.zitadelService.addOidcIdentityProvider(v);
        return {ok: true};
    }

    @Component.Expose('DeleteIdentityProvider', {
        params: IdentityDeleteIdpSchemaDto
    })
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async deleteIdentityProvider(v: IdentityDeleteIdpSchemaDto) {
        await this.zitadelService.deleteIdentityProvider(v.id);
        return {ok: true};
    }

    @Component.Expose('GetScimSettings', {params: IdentityGetScimSchemaDto})
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async getScimSettings(_params: IdentityGetScimSchemaDto) {
        const baseUrl = envStr('ZITADEL_PUBLIC_URL', '');
        return {
            enabled: await this.runtimeKeys.getScimEnabled(),
            endpoint: baseUrl ? `${baseUrl}/scim/v2/` : '/scim/v2/',
            managementApiHint:
                'Zitadel exposes SCIM v2 at /scim/v2/. Token auth via PAT. See https://zitadel.com/docs/apis/scim2.',
            rotatedAt: await this.runtimeKeys.getRotatedAt()
        };
    }

    @Component.Expose('SetScimEnabled', {params: IdentitySetScimSchemaDto})
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async setScimEnabled(v: IdentitySetScimSchemaDto) {
        await this.runtimeKeys.setScimEnabled(v.enabled);
        return {ok: true};
    }

    @Component.Expose('GetJwtIntentSettings', {
        params: IdentityGetJwtIntentSchemaDto
    })
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async getJwtIntentSettings(_params: IdentityGetJwtIntentSchemaDto) {
        const baseUrl = envStr('ZITADEL_PUBLIC_URL', '');
        return {
            enabled: true,
            tokenEndpoint: baseUrl
                ? `${baseUrl}/oauth/v2/token`
                : '/oauth/v2/token',
            grantType: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            documentation:
                'Zitadel supports the JWT bearer grant. Service-to-service callers POST a signed JWT to /oauth/v2/token to exchange it for an access token. See https://zitadel.com/docs/guides/integrate/service-users/jwt-idp.'
        };
    }

    @Component.Expose('GetSmtpSettings', {
        params: IdentityGetSmtpSettingsSchemaDto
    })
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async getSmtpSettings(_params: IdentityGetSmtpSettingsSchemaDto) {
        return await this.zitadelService.getIdentitySmtpSettings();
    }

    @Component.Expose('SetSmtpSettings', {
        params: IdentitySetSmtpSettingsSchemaDto
    })
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async setSmtpSettings(v: IdentitySetSmtpSettingsSchemaDto) {
        await this.zitadelService.setIdentitySmtpSettings(v);
        return {ok: true};
    }

    @Component.Expose('TestSmtpSettings', {
        params: IdentityTestSmtpSettingsSchemaDto
    })
    @Component.CheckPermissions(IdentityComponent.canUsePlatformAdmin)
    async testSmtpSettings(v: IdentityTestSmtpSettingsSchemaDto) {
        await this.zitadelService.testIdentitySmtpSettings(v);
        return {ok: true};
    }
}

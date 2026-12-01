import {tuning} from '@platform/config/tuning';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    certificateBundle,
    createProvisioningIdentity,
    selectRequiredTemplate
} from '../../utils/deviceConnectionProvisioningPlan.util';
import {selectConfigTemplate} from '../../utils/deviceIngress/configTemplates';
import {
    attachCertificateInstallMaterial,
    redactCertificateInstallMaterial
} from '../../utils/deviceIngress/setupInstallBundle';
import {createCertificateCredential} from './certificateCredentials';
import {plainServerUrl, tokenServerUrl} from './serverUrl';
import {createPendingTokenCredential} from './tokenCredentials';
import {planSslCa} from './wsTrust';

import type {DeviceIngressSetupPlanParams} from '@contracts/deviceIngress';
import type {
    CertificateCredentialFactory,
    CreateSetupPlanInput,
    SetupPlanResult
} from '../../types/deviceConnectionProvisioningPlan.types';
import type {ConfigTemplate} from '../../types/deviceIngress/deviceConnectionConfigTemplates.types';
import type {
    DeviceIngressCredential,
    DeviceIngressIdentity
} from '../../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {ProvisioningRepository} from '../../types/deviceIngress/deviceConnectionProvisioningPlan.types';
import type {CertificateInstallMaterial} from '../../types/deviceIngress/deviceConnectionSetupInstallBundle.types';

const defaultCertificateCredentials: CertificateCredentialFactory = {
    create: createCertificateCredential
};

export async function createSetupPlan(
    input: CreateSetupPlanInput
): Promise<SetupPlanResult> {
    const profile = selectRequiredTemplate(input.params);
    const identity = await createProvisioningIdentity(input, profile);
    const credential = await createProvisioningCredential(
        input,
        identity,
        profile
    );
    const publicBundle = publicProvisioningBundle(
        input,
        identity,
        credential,
        profile
    );
    const storedBundle = storedProvisioningBundle(
        publicBundle,
        input.params.reportedExternalId,
        credential
    );
    const session = await input.repository.createSetupSession({
        organizationId: input.organizationId,
        reportedExternalId: input.params.reportedExternalId,
        profileId: profile.id,
        bundle: storedBundle,
        expiresAt: setupExpiresAt().toISOString()
    });
    return {
        sessionId: session.id,
        identity,
        credential,
        profile,
        preferredApplyMethod: profile.provisioning.preferredApplyMethod,
        expiresAt: session.expiresAt,
        bundle: {...publicBundle, sessionId: session.id}
    };
}

async function createProvisioningCredential(
    input: CreateSetupPlanInput,
    identity: DeviceIngressIdentity,
    profile: ConfigTemplate
): Promise<DeviceIngressCredential | null> {
    if (profile.securityModel === 'certificate') {
        return createProvisioningCertificate(input, identity);
    }
    if (profile.securityModel !== 'direct_token') return null;
    return createPendingTokenCredential({
        organizationId: input.organizationId,
        identityId: identity.id,
        repository: input.repository
    });
}

async function createProvisioningCertificate(
    input: CreateSetupPlanInput,
    identity: DeviceIngressIdentity
): Promise<DeviceIngressCredential> {
    if (!input.params.certificateId) {
        throw DomainError.invalidParams(
            'certificateId is required for certificate ingress profile'
        );
    }
    return (
        input.certificateCredentials ?? defaultCertificateCredentials
    ).create({
        organizationId: input.organizationId,
        identityId: identity.id,
        certificateId: input.params.certificateId,
        state: 'pending'
    });
}

function publicProvisioningBundle(
    input: CreateSetupPlanInput,
    identity: DeviceIngressIdentity,
    credential: (DeviceIngressCredential & {tokenOnce?: string}) | null,
    profile: ConfigTemplate
): Record<string, unknown> {
    return {
        organizationId: input.organizationId,
        identityId: identity.id,
        securityModel: profile.securityModel,
        transport: profile.transport,
        riskLevel: profile.riskLevel,
        applyMethod: profile.provisioning.preferredApplyMethod,
        deviceConfig: deviceConfig(input.params.reportedExternalId, credential),
        certificates: certificateBundle(
            credential,
            input.certificateInstallMaterial
        ),
        tokenOnce: credential?.tokenOnce,
        warnings: profile.warnings ?? [],
        requiresReboot: profile.provisioning.requiresReboot
    };
}

function storedProvisioningBundle(
    publicBundle: Record<string, unknown>,
    reportedExternalId: string,
    credential: (DeviceIngressCredential & {tokenOnce?: string}) | null
): Record<string, unknown> {
    const {tokenOnce: _secret, ...safe} = publicBundle;
    // The saved copy must never carry the one-time key: rebuild the address without it.
    const credentialWithoutTokenOnce = credential
        ? {...credential, tokenOnce: undefined}
        : null;
    return redactCertificateInstallMaterial({
        ...safe,
        deviceConfig: deviceConfig(
            reportedExternalId,
            credentialWithoutTokenOnce
        )
    });
}

function deviceConfig(
    reportedExternalId: string,
    credential: (DeviceIngressCredential & {tokenOnce?: string}) | null
): Record<string, unknown> {
    if (credential?.credentialType === 'certificate') {
        return {
            ws: {
                enable: true,
                server: plainServerUrl(reportedExternalId),
                ssl_ca: 'user_ca.pem'
            }
        };
    }
    const token = credential?.tokenOnce;
    const sslCa = planSslCa(plainServerUrl(reportedExternalId));
    return {
        ws: {
            enable: true,
            server: token
                ? tokenServerUrl(reportedExternalId, token)
                : plainServerUrl(reportedExternalId),
            // Token is in the address, so device should verify the target; omitted keeps its own value
            ...(sslCa ? {ssl_ca: sslCa} : {})
        }
    };
}

function setupExpiresAt(): Date {
    return new Date(
        Date.now() + tuning.deviceIngress.provisioningSessionTtlMinutes * 60_000
    );
}

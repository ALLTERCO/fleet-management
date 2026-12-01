import {DomainError} from '@platform/shared/errors/domainError';

import {selectConfigTemplate} from './deviceIngress/configTemplates';
import {attachCertificateInstallMaterial} from './deviceIngress/setupInstallBundle';

import type {DeviceIngressSetupPlanParams} from '@contracts/deviceIngress';
import type {CreateSetupPlanInput} from '../types/deviceConnectionProvisioningPlan.types';
import type {ConfigTemplate} from '../types/deviceIngress/deviceConnectionConfigTemplates.types';
import type {
    DeviceIngressCredential,
    DeviceIngressIdentity
} from '../types/deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {CertificateInstallMaterial} from '../types/deviceIngress/deviceConnectionSetupInstallBundle.types';

export function selectRequiredTemplate(
    params: DeviceIngressSetupPlanParams
): ConfigTemplate {
    const hints = params.capabilities as
        | {
              modelFamily?: string;
              componentTypes?: string[];
              protocols?: string[];
          }
        | undefined;
    const template = selectConfigTemplate(
        {
            model: params.model,
            modelFamily: hints?.modelFamily,
            componentTypes: hints?.componentTypes,
            protocols: hints?.protocols
        },
        params.preferredProfileId
    );
    if (!template)
        throw DomainError.invalidParams('no matching ingress profile');
    return template;
}

export async function createProvisioningIdentity(
    input: CreateSetupPlanInput,
    profile: ConfigTemplate
): Promise<DeviceIngressIdentity> {
    return input.repository.createIdentity({
        organizationId: input.organizationId,
        subjectType:
            profile.securityModel === 'connector' ? 'connector' : 'device',
        subjectId: input.params.reportedExternalId,
        displayName: input.params.reportedExternalId,
        securityModel: profile.securityModel,
        transport: profile.transport,
        riskLevel: profile.riskLevel,
        // Setup.Plan is the authorization step, so the identity starts usable.
        status: 'active',
        expectedExternalId: input.params.reportedExternalId
    });
}

export function certificateBundle(
    credential: DeviceIngressCredential | null,
    installMaterial?: CertificateInstallMaterial | null
): Record<string, unknown> | undefined {
    if (credential?.credentialType !== 'certificate') {
        return undefined;
    }
    const bundle = {
        certificateId: credential.certificateId,
        fingerprintSha256: credential.certificateFingerprint,
        notBefore: credential.notBefore,
        notAfter: credential.notAfter,
        requiresClientKey: installMaterial?.requiresClientKey === true
    };
    const material =
        installMaterial?.certificateId === credential.certificateId
            ? installMaterial
            : null;
    if (!material) return bundle;
    const withInstall = attachCertificateInstallMaterial(
        {certificates: bundle},
        material
    );
    return withInstall.certificates as Record<string, unknown>;
}

import type {DeviceIngressSetupPlanParams} from '@contracts/deviceIngress';
import type {ConfigTemplate} from './deviceIngress/deviceConnectionConfigTemplates.types';
import type {
    DeviceIngressCredential,
    DeviceIngressIdentity
} from './deviceIngress/deviceConnectionDeviceIngressRepository.types';
import type {ProvisioningRepository} from './deviceIngress/deviceConnectionProvisioningPlan.types';
import type {CertificateInstallMaterial} from './deviceIngress/deviceConnectionSetupInstallBundle.types';

export interface CreateSetupPlanInput {
    organizationId: string;
    params: DeviceIngressSetupPlanParams;
    repository: ProvisioningRepository;
    certificateCredentials?: CertificateCredentialFactory;
    certificateInstallMaterial?: CertificateInstallMaterial | null;
}

export interface SetupPlanResult {
    sessionId: string;
    identity: DeviceIngressIdentity;
    credential: DeviceIngressCredential | null;
    profile: ConfigTemplate;
    preferredApplyMethod: string;
    expiresAt: string;
    bundle: Record<string, unknown>;
}

export interface CertificateCredentialFactory {
    create(input: {
        organizationId: string;
        identityId: string;
        certificateId: string;
        state: 'active' | 'pending';
    }): Promise<DeviceIngressCredential>;
}

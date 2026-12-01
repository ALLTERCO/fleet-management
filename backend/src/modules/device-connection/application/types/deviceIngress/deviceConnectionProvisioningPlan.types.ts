import type {
    CreateCredentialInput,
    CreateIdentityInput,
    CreateSetupSessionInput,
    DeviceIngressCredential,
    DeviceIngressIdentity,
    DeviceIngressSetupSession
} from './deviceConnectionDeviceIngressRepository.types';

export interface ProvisioningRepository {
    createIdentity(input: CreateIdentityInput): Promise<DeviceIngressIdentity>;
    createCredential(
        input: CreateCredentialInput
    ): Promise<DeviceIngressCredential>;
    createSetupSession(
        input: CreateSetupSessionInput
    ): Promise<DeviceIngressSetupSession>;
}

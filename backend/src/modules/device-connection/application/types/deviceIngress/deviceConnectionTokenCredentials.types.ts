import type {
    CreateCredentialInput,
    DeviceIngressCredential
} from './deviceConnectionDeviceIngressRepository.types';

export interface CreateTokenCredentialRepository {
    createCredential(
        input: CreateCredentialInput
    ): Promise<DeviceIngressCredential>;
}

export interface TokenCredentialRepository
    extends CreateTokenCredentialRepository {
    updateCredentialState(input: {
        organizationId: string;
        credentialId: string;
        state: DeviceIngressCredential['state'];
    }): Promise<DeviceIngressCredential | null>;
    finalizeCredentialRotation(input: {
        organizationId: string;
        credentialId: string;
    }): Promise<DeviceIngressCredential | null>;
}

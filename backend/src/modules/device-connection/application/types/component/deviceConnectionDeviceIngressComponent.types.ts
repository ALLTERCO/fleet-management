import type {CertificateImportedResponse} from '@contracts/certificate';
import type {Caller} from '@platform/rpc/Caller';
import type * as repository from '../../../adapters/repositories/deviceIngress/deviceIngressRepository';
import type * as rotationJobRepository from '../../../adapters/repositories/deviceIngress/rotationJobRepository';
import type {DeviceIngressCredential} from '../deviceIngress/deviceConnectionDeviceIngressRepository.types';

export interface DeviceIngressDeps {
    repository: typeof repository;
    rotationJobs: typeof rotationJobRepository;
    certificates: DeviceIngressCertificateIssuer;
    certificateCredentials?: DeviceIngressCertificateCredentialFactory;
    readUserCaPem: () => string;
}

interface DeviceIngressCertificateIssuer {
    signCsr(
        params: unknown,
        sender: Caller
    ): Promise<CertificateImportedResponse>;
    issueDeviceCert(
        params: unknown,
        sender: Caller
    ): Promise<CertificateImportedResponse>;
    issueProvisioningDeviceCert(
        params: unknown,
        sender: Caller
    ): Promise<CertificateImportedResponse>;
    export(
        params: unknown,
        sender: Caller
    ): Promise<DeviceIngressCertificateExport>;
}

export interface DeviceIngressCertificateExport {
    id: string;
    name: string;
    pem: string;
    privateKeyPem?: string;
}

interface DeviceIngressCertificateCredentialFactory {
    create(input: {
        organizationId: string;
        identityId: string;
        certificateId: string;
        state: 'active' | 'pending';
    }): Promise<DeviceIngressCredential>;
}

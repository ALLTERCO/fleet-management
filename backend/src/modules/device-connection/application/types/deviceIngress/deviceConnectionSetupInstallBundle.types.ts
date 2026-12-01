export interface CertificateInstallMaterial {
    certificateId: string;
    clientCertPem: string;
    clientKeyPem?: string;
    userCaPem: string;
    requiresClientKey: boolean;
}

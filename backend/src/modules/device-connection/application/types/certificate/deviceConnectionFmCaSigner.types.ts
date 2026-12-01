export interface IssuedCert {
    pem: string;
    privateKeyPem: string;
    serial: string;
    notBefore: Date;
    notAfter: Date;
}

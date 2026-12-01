export interface IssueOptions {
    shellyId: string;
    // Always stamped as O=<org> so ingress can trust the subject's owning org.
    organizationId: string;
    validityDays?: number;
}

export interface SignedCsr {
    pem: string;
    serial: string;
    notBefore: Date;
    notAfter: Date;
    subjectCn: string;
}

export interface SignValidatedCsrOptions {
    csrPem: string;
    subjectCn: string;
    organizationId: string;
    validityDays?: number;
}

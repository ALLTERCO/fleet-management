import {createHash} from 'node:crypto';

import {Injectable} from '@nestjs/common';
import nodemailer, {type Transporter} from 'nodemailer';

import {TransporterPool} from '../delivery/transporterPool';

import type Mailer from 'nodemailer/lib/mailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport';

export type EmailMessage = Parameters<
    InstanceType<typeof Mailer>['sendMail']
>[0];
export type DirectEmailTransportOptions = SMTPTransport.Options;
export type DirectEmailTransport = Transporter;

export type PooledEmailTransportConfig = SMTPTransport.Options & {
    dkim?: unknown;
};

export function createDirectEmailTransport(
    options: DirectEmailTransportOptions
): DirectEmailTransport {
    return nodemailer.createTransport(options);
}

export interface PooledEmailSendResult {
    messageId?: string | null;
    /** Recipients the server accepted / rejected. A non-empty `rejected`
     *  with an empty `accepted` is a full bounce the SMTP adapter must
     *  surface instead of reporting success. */
    accepted: string[];
    rejected: string[];
    response?: string;
}

// nodemailer reports accepted/rejected as string | {address} entries.
function toAddressList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value
        .map((entry) =>
            typeof entry === 'string'
                ? entry
                : entry && typeof entry === 'object' && 'address' in entry
                  ? String((entry as {address: unknown}).address)
                  : ''
        )
        .filter(Boolean);
}

function poolKey(config: PooledEmailTransportConfig): string {
    return createHash('sha256').update(JSON.stringify(config)).digest('hex');
}

const TRANSPORT_ERR_CODES = new Set([
    'EAUTH',
    'ECONNECTION',
    'ECONNRESET',
    'ETIMEDOUT',
    'ESOCKET',
    'EDNS'
]);

function isTransportError(err: unknown): boolean {
    const code = (err as {code?: unknown})?.code;
    return typeof code === 'string' && TRANSPORT_ERR_CODES.has(code);
}

/** What EmailProvider offers its takers. */
export interface EmailProviderContract
    extends Pick<
        EmailProvider,
        'verifyPooledEmailTransport' | 'sendPooledEmail'
    > {}

/** Pooled SMTP sends: one shared transporter per transport config. */
@Injectable()
export class EmailProvider implements EmailProviderContract {
    constructor(private readonly transporters: TransporterPool) {}

    async verifyPooledEmailTransport(
        config: PooledEmailTransportConfig
    ): Promise<void> {
        const {transporter, key} = this.acquirePooledTransport(config);
        try {
            await transporter.verify();
        } catch (err) {
            this.invalidateOnTransportError(key, err);
            throw err;
        }
    }

    async sendPooledEmail(
        config: PooledEmailTransportConfig,
        message: EmailMessage
    ): Promise<PooledEmailSendResult> {
        const {transporter, key} = this.acquirePooledTransport(config);
        try {
            const info = (await transporter.sendMail(
                message
            )) as SMTPTransport.SentMessageInfo;
            return {
                messageId: info.messageId,
                accepted: toAddressList(info.accepted),
                rejected: toAddressList(info.rejected),
                response: info.response
            };
        } catch (err) {
            this.invalidateOnTransportError(key, err);
            throw err;
        }
    }

    private acquirePooledTransport(config: PooledEmailTransportConfig): {
        transporter: DirectEmailTransport;
        key: string;
    } {
        const key = poolKey(config);
        const transporter = this.transporters.getOrCreateTransporter(key, () =>
            nodemailer.createTransport(config as SMTPTransport.Options)
        );
        return {transporter, key};
    }

    private invalidateOnTransportError(key: string, err: unknown): void {
        if (isTransportError(err)) this.transporters.invalidateTransporter(key);
    }
}

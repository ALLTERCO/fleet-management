/**
 * Public API types for the `mail.*` namespace — SMTP send.
 */

import {DescribeBuilder, type DescribeOutput} from './_describe';
import {dtoSchema} from './_dtoClass';
import {MailSendParamsDto} from './mail.dto';

import type {JsonSchema} from './_schema';

export const MAIL_SEND_RESPONSE_SCHEMA: JsonSchema = {
    type: 'object',
    description:
        'nodemailer SendInfo — messageId, envelope, accepted[], rejected[], response',
    additionalProperties: true
};

export const MAIL_DESCRIBE: DescribeOutput = new DescribeBuilder('mail', {
    kind: 'fleet-manager',
    description: 'Send email through the configured server SMTP transport.'
})
    .registerMethod('Send', {
        safety: {operation: 'execute'},
        params: dtoSchema(MailSendParamsDto),
        response: MAIL_SEND_RESPONSE_SCHEMA,
        permission: {
            note: 'provider-support-only — uses instance-wide SMTP identity'
        },
        description: 'Send an email via the configured SMTP transport.'
    })
    .build();

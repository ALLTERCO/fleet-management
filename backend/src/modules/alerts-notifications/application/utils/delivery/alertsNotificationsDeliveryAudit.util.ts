/**
 * Pure audit helpers of the delivery outbox: recipient and severity a
 * recipient-audit row records.
 */

import type {ChannelProvider} from '../../../../../types/api/channel';
import type {DeliveryPayload} from '../../types/delivery/types';

export const RECIPIENT_CONFIG_KEY_BY_PROVIDER: Record<ChannelProvider, string> =
    {
        email_smtp: 'to',
        generic_webhook: 'url',
        slack_webhook: 'url',
        teams_workflow_webhook: 'url',
        telegram_bot: 'chatId',
        push_fcm: 'token',
        sms_twilio: 'to',
        voice_twilio: 'to',
        webhook_signed: 'url'
    };

export function extractRecipient(
    provider: ChannelProvider,
    config: Record<string, unknown>
): string {
    const key = RECIPIENT_CONFIG_KEY_BY_PROVIDER[provider];
    const v = config[key];
    return typeof v === 'string' ? v : '';
}

export function severityForAudit(
    message: DeliveryPayload
): 'critical' | 'warning' | 'info' | null {
    const s = message.severity;
    return s === 'critical' || s === 'warning' || s === 'info' ? s : null;
}

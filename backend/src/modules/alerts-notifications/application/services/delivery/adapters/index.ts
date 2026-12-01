/**
 * Adapter registry. The OutboxWorker looks up a `DeliveryAdapter` by
 * provider key — adding a new provider is a one-line registration plus
 * a new file.
 */

import {Injectable} from '@nestjs/common';

import {GenericWebhook} from './genericWebhook';
import {PushFcm} from './pushFcm';
import {SlackWebhook} from './slackWebhook';
import {smsTwilioAdapter} from './smsTwilio';
import {Smtp} from './smtp';
import {TeamsWorkflow} from './teamsWorkflow';
import {TelegramBot} from './telegramBot';
import {voiceTwilioAdapter} from './voiceTwilio';
import {WebhookSignedAdapter} from './webhookSignedAdapter';

import type {ChannelProvider} from '../../../../../../types/api/channel';
import type {DeliveryAdapter} from '../../../types/delivery/types';

/** What Adapters offers its takers. */
export interface AdaptersContract
    extends Pick<
        Adapters,
        'getAdapter' | 'supportedProviders' | 'setAdapterForTests'
    > {}

@Injectable()
export class Adapters implements AdaptersContract {
    private readonly ADAPTERS: Partial<
        Record<ChannelProvider, DeliveryAdapter>
    >;

    constructor(
        smtp: Smtp,
        genericWebhook: GenericWebhook,
        slackWebhook: SlackWebhook,
        teamsWorkflow: TeamsWorkflow,
        telegramBot: TelegramBot,
        pushFcm: PushFcm,
        webhookSigned: WebhookSignedAdapter
    ) {
        this.ADAPTERS = {
            email_smtp: smtp,
            generic_webhook: genericWebhook,
            slack_webhook: slackWebhook,
            teams_workflow_webhook: teamsWorkflow,
            telegram_bot: telegramBot,
            push_fcm: pushFcm,
            sms_twilio: smsTwilioAdapter,
            voice_twilio: voiceTwilioAdapter,
            webhook_signed: webhookSigned
        };
    }

    getAdapter(provider: ChannelProvider): DeliveryAdapter | undefined {
        return this.ADAPTERS[provider];
    }

    supportedProviders(): ChannelProvider[] {
        return Object.keys(this.ADAPTERS) as ChannelProvider[];
    }

    // Test seam: swap in a stub adapter, get a teardown that restores the
    // original. Used to assert delivery wiring without hitting the network.
    setAdapterForTests(
        provider: ChannelProvider,
        stub: DeliveryAdapter
    ): () => void {
        const prev = this.ADAPTERS[provider];
        this.ADAPTERS[provider] = stub;
        return () => {
            if (prev) this.ADAPTERS[provider] = prev;
            else delete this.ADAPTERS[provider];
        };
    }
}

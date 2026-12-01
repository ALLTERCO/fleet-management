import {Module} from '@nestjs/common';

import {RedisModule} from '../../platform/redis/redis.module';
import {DeviceConnectionModule} from '../device-connection/device-connection.module';
import {DevicesModule} from '../devices/devices.module';
import {DevicesEventsFacade} from '../devices/public/facade/devices.events.facade';
import {DevicesReadsFacade} from '../devices/public/facade/devices.reads.facade';
import {DevicesRegistryFacade} from '../devices/public/facade/devices.registry.facade';
import {DevicesShellyEventsFacade} from '../devices/public/facade/devices.shellyEvents.facade';
import {IdentityAccessModule} from '../identity-access/identity-access.module';
import {OrganizationModule} from '../organization/organization.module';
import {VirtualDevicesModule} from '../virtual-devices/virtual-devices.module';
import {AlertEngine} from './application/services/AlertEngine';
import {AlertFireMetrics} from './application/services/alert/alertFireMetrics';
import {BillCounterHoldReporter} from './application/services/alert/billCounterHold';
import {AlertEvaluationPort} from './application/services/alert/evaluationPort';
import {Evaluators} from './application/services/alert/evaluators';
import {AnomalyBand} from './application/services/alert/evaluators/anomalyBand';
import {ChangeEvent} from './application/services/alert/evaluators/changeEvent';
import {NotifiedFallback} from './application/services/alert/notifiedFallback';
import {OpenAlertSet} from './application/services/alert/openAlertSet';
import {OpenInstanceReadBatchService} from './application/services/alert/openInstanceReadBatch';
import {RuleSweepService} from './application/services/alert/RuleSweep';
import {RulePreview} from './application/services/alert/rulePreview';
import {SubjectMembershipResolver} from './application/services/alert/subjectForEvent';
import {SyntheticAlert} from './application/services/alert/syntheticAlert';
import {SystemHealthPublicationFenceScope} from './application/services/alert/systemHealthPublicationFence';
import {SystemHealthSweepService} from './application/services/alert/systemHealthSweep';
import AlertComponent from './application/services/component/AlertComponent';
import ChannelComponent from './application/services/component/ChannelComponent';
import MailComponent from './application/services/component/MailComponent';
import MessageTextComponent from './application/services/component/MessageTextComponent';
import NotificationComponent from './application/services/component/NotificationComponent';
import NotificationPolicyComponent from './application/services/component/NotificationPolicyComponent';
import {AlertsNotificationsExternalFacadesService} from './application/services/component/notification/alertsNotificationsExternalFacades.service';
import {AlertsNotificationsPreviewAccessService} from './application/services/component/notification/alertsNotificationsPreviewAccess.service';
import {NotificationChannelHandlers} from './application/services/component/notification/notificationChannelHandlers';
import {NotificationMessageTemplateHandlers} from './application/services/component/notification/notificationMessageTemplateHandlers';
import {NotificationRoutingHandlers} from './application/services/component/notification/notificationRoutingHandlers';
import WebhookComponent from './application/services/component/WebhookComponent';
import {Adapters} from './application/services/delivery/adapters';
import {Http} from './application/services/delivery/adapters/_http';
import {EmailTemplate} from './application/services/delivery/adapters/emailTemplate';
import {FcmAuth} from './application/services/delivery/adapters/fcmAuth';
import {GenericWebhook} from './application/services/delivery/adapters/genericWebhook';
import {HttpBreaker} from './application/services/delivery/adapters/httpBreaker';
import {PushFcm} from './application/services/delivery/adapters/pushFcm';
import {SlackWebhook} from './application/services/delivery/adapters/slackWebhook';
import {Smtp} from './application/services/delivery/adapters/smtp';
import {TeamsWorkflow} from './application/services/delivery/adapters/teamsWorkflow';
import {TelegramBot} from './application/services/delivery/adapters/telegramBot';
import {WebhookSignedAdapter} from './application/services/delivery/adapters/webhookSignedAdapter';
import {AttachmentCache} from './application/services/delivery/attachmentCache';
import {AttachmentProbe} from './application/services/delivery/attachmentProbe';
import {DeliveryMetrics} from './application/services/delivery/DeliveryMetrics';
import {EgressPolicy} from './application/services/delivery/egressPolicy';
import {EmailTemplateResolver} from './application/services/delivery/emailTemplateResolver';
import {EndpointSecretStore} from './application/services/delivery/endpointSecretStore';
import {OauthConsent} from './application/services/delivery/oauthConsent';
import {ProviderTestRunner} from './application/services/delivery/ProviderTestRunner';
import {SpecialPurposeRanges} from './application/services/delivery/specialPurposeRanges';
import {TransporterPool} from './application/services/delivery/transporterPool';
import {EmailProvider} from './application/services/email/EmailProvider';
import {LegacyHeaderSecrets} from './application/services/notification/legacyHeaderSecrets';
import {Matchers} from './application/services/notification/matchers';
import {MessageTemplateResolver} from './application/services/notification/messageTemplateResolver';
import {NotificationInhibition} from './application/services/notification/NotificationInhibition';
import {NotificationRouter} from './application/services/notification/NotificationRouter';
import {RecipientResolver} from './application/services/notification/RecipientResolver';
import {RoutingPolicyEvaluator} from './application/services/notification/RoutingPolicyEvaluator';
import {RuleSweepScheduler} from './application/workers/alert/alertsNotificationsRuleSweep.scheduler';
import {SystemHealthSweepWorker} from './application/workers/alert/alertsNotificationsSystemHealthSweep.worker';
import {OAuthStatePruner} from './application/workers/delivery/alertsNotificationsOAuthStatePruner.worker';
import {OutboxWorker} from './application/workers/delivery/OutboxWorker';
import {AlertsNotificationsFacade} from './public/facade/alertsNotifications.facade';

export {setAlertsNotificationsAttributeWindow} from './application/services/ports/attributeWindow.slot';
export {setAlertsNotificationsCostBudgetSpend} from './application/services/ports/costBudgetSpend.slot';
export {setAlertsNotificationsEnergySyncHealth} from './application/services/ports/energySyncHealth.slot';
export {setAlertsNotificationsOrganizationActivity} from './application/services/ports/organizationActivity.slot';
export {setAlertsNotificationsUploadTicket} from './application/services/ports/uploadTicket.slot';

/** Alerts-notifications' door: provides and exports the alert engine, the alert evaluation port (devices' events adapter schedules rule evaluations on it), the facade class, the bill counter-hold reporter, the legacy channel header secrets mover (app's startup data step runs it) and the outbox worker (app starts and stops it); provides the delivery metrics poller (the outbox worker starts and stops it), the email template resolver, the message template resolver, the alert, channel and notification RPC components, the notification channel and message template handlers, the notification preview access check, the notification router, the recipient resolver, the notified fallback, the open alert set, the rule preview, the subject membership resolver, the system health publication fence scope and the oauth state pruner, rule sweep and system health sweep workers. */
@Module({
    imports: [
        DeviceConnectionModule,
        DevicesModule,
        IdentityAccessModule,
        OrganizationModule,
        RedisModule,
        VirtualDevicesModule
    ],
    providers: [
        DevicesEventsFacade,
        DevicesReadsFacade,
        DevicesRegistryFacade,
        DevicesShellyEventsFacade,
        Adapters,
        AlertComponent,
        AlertEngine,
        AlertEvaluationPort,
        AlertFireMetrics,
        AlertsNotificationsFacade,
        AlertsNotificationsPreviewAccessService,
        AnomalyBand,
        AttachmentCache,
        AttachmentProbe,
        BillCounterHoldReporter,
        ChangeEvent,
        ChannelComponent,
        DeliveryMetrics,
        EgressPolicy,
        EmailProvider,
        EmailTemplate,
        EmailTemplateResolver,
        Evaluators,
        FcmAuth,
        GenericWebhook,
        Http,
        HttpBreaker,
        LegacyHeaderSecrets,
        Matchers,
        MessageTemplateResolver,
        NotificationChannelHandlers,
        NotificationComponent,
        AlertsNotificationsExternalFacadesService,
        NotificationInhibition,
        NotificationMessageTemplateHandlers,
        NotificationRouter,
        NotificationRoutingHandlers,
        NotifiedFallback,
        OAuthStatePruner,
        EndpointSecretStore,
        OauthConsent,
        OpenAlertSet,
        OpenInstanceReadBatchService,
        ProviderTestRunner,
        PushFcm,
        RecipientResolver,
        RoutingPolicyEvaluator,
        RulePreview,
        RuleSweepScheduler,
        RuleSweepService,
        SlackWebhook,
        Smtp,
        SpecialPurposeRanges,
        SubjectMembershipResolver,
        SyntheticAlert,
        SystemHealthPublicationFenceScope,
        SystemHealthSweepService,
        TeamsWorkflow,
        TelegramBot,
        TransporterPool,
        OutboxWorker,
        SystemHealthSweepWorker,
        WebhookSignedAdapter,
        MessageTextComponent,
        NotificationPolicyComponent,
        WebhookComponent,
        MailComponent
    ],
    exports: [
        AlertEngine,
        AlertEvaluationPort,
        AlertsNotificationsFacade,
        AnomalyBand,
        BillCounterHoldReporter,
        ChangeEvent,
        LegacyHeaderSecrets,
        EndpointSecretStore,
        OauthConsent,
        OutboxWorker
    ]
})
export class AlertsNotificationsModule {}

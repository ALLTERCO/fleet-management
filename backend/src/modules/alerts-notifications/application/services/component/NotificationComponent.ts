/**
 * Notification namespace — push-notification (mobile / web push) token
 * registry. Distinct from System.Subscribe / Unsubscribe, which are
 * per-connection WebSocket lifecycle hooks; this manages the persisted
 * token table instead.
 *
 * Permissions:
 *   - Subscribe is @ReadOnly but requires an authenticated caller
 *     (non-empty username). Tokens are bound to the caller's user_id at
 *     insert time; the unique constraint is (token, user_id), so a
 *     different user re-registering a token inserts a new row rather
 *     than hijacking the existing one.
 *   - ListTokens requires admin (enumerates every token across users).
 */

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {
    type DeliveryJob,
    type DestinationGroup,
    type DestinationModel,
    NOTIFICATION_DESCRIBE
} from '../../../../../types/api/notification';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import {OutboxWorker} from '../../workers/delivery/OutboxWorker';
import {AlertsNotificationsExternalFacadesService} from './notification/alertsNotificationsExternalFacades.service';
import {AlertsNotificationsPreviewAccessService} from './notification/alertsNotificationsPreviewAccess.service';
import {renderTemplateRpc} from './notification/alertsNotificationsTemplateRender.service';
import * as AssetHandlers from './notification/notificationAssetHandlers';
import * as BundleHandlers from './notification/notificationBundleHandlers';
import {NotificationChannelHandlers} from './notification/notificationChannelHandlers';
import * as Dest from './notification/notificationDestinationHandlers';
import * as Tpl from './notification/notificationEmailTemplateHandlers';
import * as HistoryHandlers from './notification/notificationHistoryHandlers';
import * as InboxHandlers from './notification/notificationInboxHandlers';
import {NotificationMessageTemplateHandlers} from './notification/notificationMessageTemplateHandlers';
import * as RoutingHandlers from './notification/notificationRoutingHandlers';
import {NotificationRoutingHandlers} from './notification/notificationRoutingHandlers';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

// The `notification` authz resource is a destination group. Inbox item,
// delivery job, template and asset ids are not group ids, so these methods
// check the grant alone.
// Inbox read state is the caller's own data: reading the inbox allows it.
const NOT_A_DESTINATION_GROUP_ID = (): undefined => undefined;

@Injectable()
export default class NotificationComponent extends Component {
    constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly previewAccess: AlertsNotificationsPreviewAccessService,
        private readonly outboxWorker: OutboxWorker,
        private readonly channelHandlers: NotificationChannelHandlers,
        private readonly messageTemplateHandlers: NotificationMessageTemplateHandlers,
        private readonly routingHandlers: NotificationRoutingHandlers,
        private readonly ext: AlertsNotificationsExternalFacadesService
    ) {
        super('notification', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    private static canUseAuthenticatedRead(
        this: NotificationComponent,
        sender: Caller
    ): boolean {
        return this.identityAccess.canUseAuthenticatedRead(sender);
    }

    private static canUsePlatformAdmin(
        this: NotificationComponent,
        sender: Caller
    ): boolean {
        return this.identityAccess.canUsePlatformAdmin(sender);
    }

    private static async canCreateOrUpdateNotifications(
        this: NotificationComponent,
        sender: Caller
    ): Promise<boolean> {
        const [canCreate, canUpdate] = await Promise.all([
            this.identityAccess.canPerformComponentOperationAsync(
                sender,
                'notifications',
                'create'
            ),
            this.identityAccess.canPerformComponentOperationAsync(
                sender,
                'notifications',
                'update'
            )
        ]);
        return [canCreate, canUpdate].some(
            this.identityAccess.isComponentPermissionAllowed
        );
    }

    // Delivery jobs, templates and email assets belong to the whole tenant; no
    // scope selector names them, so a grant narrowed to some groups never reaches one.
    private requireTenantWideNotificationGrant(
        sender: Caller,
        operation: 'read' | 'update' | 'delete'
    ): Promise<void> {
        return this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'notifications',
            operation
        );
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return NOTIFICATION_DESCRIBE;
    }

    @Component.Expose('Subscribe')
    @Component.Alias('fleetmanager.subscribetonotifications')
    @Component.CheckPermissions(NotificationComponent.canUseAuthenticatedRead)
    async subscribe(rawParams: unknown, sender: Caller) {
        return InboxHandlers.subscribe(rawParams, sender);
    }

    // get_all_tokens returns every user's push token across every tenant
    // with no scope filter — provider support only.
    @Component.Expose('ListTokens')
    @Component.Alias('fleetmanager.listnotificationtokens')
    @Component.CheckPermissions(NotificationComponent.canUsePlatformAdmin)
    async listTokens(params: unknown) {
        return InboxHandlers.listTokens(params);
    }

    @Component.NoAudit
    @Component.Expose('Inbox.List')
    @Component.CrudPermission('notifications', 'read')
    async listInbox(params: unknown, sender: Caller) {
        return InboxHandlers.listInbox(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('Inbox.Get')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async getInbox(params: unknown, sender: Caller) {
        return InboxHandlers.getInbox(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('Inbox.GetMany')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async getInboxMany(params: unknown, sender: Caller) {
        return InboxHandlers.getInboxMany(params, sender);
    }

    @Component.Expose('Inbox.MarkRead')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async markInboxRead(params: unknown, sender: Caller) {
        return InboxHandlers.markInboxRead(params, sender);
    }

    @Component.Expose('Inbox.MarkUnread')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async markInboxUnread(params: unknown, sender: Caller) {
        return InboxHandlers.markInboxUnread(params, sender);
    }

    @Component.Expose('Inbox.MarkAllRead')
    @Component.CrudPermission('notifications', 'read')
    async markAllInboxRead(params: unknown, sender: Caller) {
        return InboxHandlers.markAllInboxRead(params, sender);
    }

    // --- Destinations ----------------------------------------------------

    @Component.NoAudit
    @Component.Expose('Destination.GetModel')
    @Component.CrudPermission('notifications', 'read')
    destinationGetModel(params: unknown): DestinationModel {
        return Dest.destinationGetModel(params);
    }

    @Component.NoAudit
    @Component.Expose('Destination.List')
    @Component.CrudPermission('notifications', 'read')
    async destinationList(params: unknown, sender: Caller) {
        return Dest.destinationList(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('Destination.Get')
    @Component.CrudPermission('notifications', 'read')
    async destinationGet(
        params: unknown,
        sender: Caller
    ): Promise<DestinationGroup> {
        return Dest.destinationGet(params, sender);
    }

    @Component.Expose('Destination.Create')
    @Component.CrudPermission('notifications', 'create')
    async destinationCreate(
        params: unknown,
        sender: Caller
    ): Promise<DestinationGroup> {
        return Dest.destinationCreate(params, sender, this.ext.audit);
    }

    @Component.Expose('Destination.Update')
    @Component.CrudPermission('notifications', 'update', (p) => p?.id)
    async destinationUpdate(
        params: unknown,
        sender: Caller
    ): Promise<DestinationGroup> {
        return Dest.destinationUpdate(params, sender, this.ext.audit);
    }

    @Component.Expose('Destination.Delete')
    @Component.CrudPermission('notifications', 'delete', (p) => p?.id)
    async destinationDelete(params: unknown, sender: Caller) {
        return Dest.destinationDelete(params, sender, this.ext.audit);
    }

    @Component.NoAudit
    @Component.Expose('Destination.ListMembers')
    @Component.CrudPermission('notifications', 'read', (p) => p?.id)
    async destinationListMembers(params: unknown, sender: Caller) {
        return Dest.destinationListMembers(params, sender);
    }

    @Component.Expose('Destination.AddMembers')
    @Component.CrudPermission('notifications', 'update', (p) => p?.id)
    async destinationAddMembers(params: unknown, sender: Caller) {
        return Dest.destinationAddMembers(params, sender, this.ext.audit);
    }

    @Component.Expose('Destination.RemoveMembers')
    @Component.CrudPermission('notifications', 'update', (p) => p?.id)
    async destinationRemoveMembers(params: unknown, sender: Caller) {
        return Dest.destinationRemoveMembers(params, sender, this.ext.audit);
    }

    // --- Delivery history ------------------------------------------------

    @Component.NoAudit
    @Component.Expose('History.List')
    @Component.CrudPermission('notifications', 'read')
    async historyList(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'read');
        return HistoryHandlers.historyList(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('History.Get')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async historyGet(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'read');
        return HistoryHandlers.historyGet(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('RenderTemplate')
    @Component.CrudPermission('notifications', 'read')
    async renderTemplateRpc(params: unknown, sender: Caller) {
        await this.previewAccess.requirePreviewSourcesReadable(sender, params);
        return renderTemplateRpc(params, sender, this.ext.organization);
    }

    @Component.NoAudit
    @Component.Expose('RenderEmailPreview')
    @Component.CrudPermission('notifications', 'read')
    async renderEmailPreview(params: unknown, sender: Caller) {
        await this.previewAccess.requirePreviewSourcesReadable(sender, params);
        return this.channelHandlers.renderEmailPreview(params, sender);
    }

    @Component.Expose('Bundle.Validate')
    @Component.CrudPermission('notifications', 'read')
    async validateBundle(params: unknown, sender: Caller) {
        return BundleHandlers.validateBundle(params, sender);
    }

    @Component.Expose('Bundle.PlanImport')
    @Component.CrudPermission('notifications', 'read')
    async planBundleImport(params: unknown, sender: Caller) {
        return BundleHandlers.planBundleImport(params, sender);
    }

    @Component.Expose('Bundle.ApplyImport')
    @Component.CrudPermission('notifications', 'update')
    async applyBundleImport(params: unknown, sender: Caller) {
        return BundleHandlers.applyBundleImport(params, sender, this.ext);
    }

    @Component.Expose('Bundle.Export')
    @Component.CrudPermission('notifications', 'read')
    async exportNativeBundle(params: unknown, sender: Caller) {
        return BundleHandlers.exportNativeBundle(params, sender, this.ext);
    }

    @Component.Expose('Bundle.ImportGrafana')
    @Component.CrudPermission('notifications', 'read')
    async importGrafanaBundle(params: unknown, sender: Caller) {
        return BundleHandlers.importGrafanaBundle(params, sender);
    }

    @Component.Expose('Bundle.ImportAlertmanager')
    @Component.CrudPermission('notifications', 'read')
    async importAlertmanagerBundle(params: unknown, sender: Caller) {
        return BundleHandlers.importAlertmanagerBundle(params, sender);
    }

    @Component.Expose('Bundle.ExportGrafana')
    @Component.CrudPermission('notifications', 'read')
    async exportGrafanaBundle(params: unknown, sender: Caller) {
        return BundleHandlers.exportGrafanaBundle(params, sender);
    }

    @Component.Expose('Bundle.ExportAlertmanager')
    @Component.CrudPermission('notifications', 'read')
    async exportAlertmanagerBundle(params: unknown, sender: Caller) {
        return BundleHandlers.exportAlertmanagerBundle(params, sender);
    }

    @Component.Expose('Preference.List')
    @Component.CrudPermission('notifications', 'read')
    async listPreferences(params: unknown, sender: Caller) {
        return RoutingHandlers.listPreferences(params, sender);
    }

    @Component.Expose('Preference.Set')
    @Component.CrudPermission('notifications', 'update')
    async setPreference(params: unknown, sender: Caller) {
        return RoutingHandlers.setPreference(params, sender);
    }

    @Component.Expose('OnCall.List')
    @Component.CrudPermission('notifications', 'read')
    async listOnCall(params: unknown, sender: Caller) {
        // On-call schedules have no location; they belong to the tenant.
        await this.requireTenantWideNotificationGrant(sender, 'read');
        return RoutingHandlers.listOnCall(params, sender);
    }

    @Component.Expose('OnCall.Set')
    @Component.CrudPermission('notifications', 'update')
    async setOnCall(params: unknown, sender: Caller) {
        // On-call schedules have no location; they belong to the tenant.
        await this.requireTenantWideNotificationGrant(sender, 'update');
        return RoutingHandlers.setOnCall(params, sender);
    }

    @Component.Expose('OnCall.Delete')
    @Component.CrudPermission('notifications', 'delete')
    async deleteOnCall(params: unknown, sender: Caller) {
        // On-call schedules have no location; they belong to the tenant.
        await this.requireTenantWideNotificationGrant(sender, 'delete');
        return RoutingHandlers.deleteOnCall(params, sender);
    }

    @Component.Expose('OnCall.Resolve')
    @Component.CrudPermission('notifications', 'read')
    async resolveOnCall(params: unknown, sender: Caller) {
        // On-call schedules have no location; they belong to the tenant.
        await this.requireTenantWideNotificationGrant(sender, 'read');
        return RoutingHandlers.resolveOnCall(params, sender);
    }

    @Component.Expose('Routing.List')
    @Component.CrudPermission('notifications', 'read')
    async listRouting(params: unknown, sender: Caller) {
        return RoutingHandlers.listRouting(params, sender);
    }

    @Component.Expose('Routing.Set')
    @Component.CrudPermission('notifications', 'update')
    async setRouting(params: unknown, sender: Caller) {
        return RoutingHandlers.setRouting(params, sender);
    }

    @Component.Expose('Routing.Delete')
    @Component.CrudPermission('notifications', 'delete')
    async deleteRouting(params: unknown, sender: Caller) {
        return RoutingHandlers.deleteRouting(params, sender);
    }

    @Component.Expose('Routing.Evaluate')
    @Component.CrudPermission('notifications', 'read')
    async evaluateRouting(params: unknown, sender: Caller) {
        return this.routingHandlers.evaluateRouting(params, sender);
    }

    @Component.Expose('History.Requeue')
    @Component.CrudPermission(
        'notifications',
        'update',
        NOT_A_DESTINATION_GROUP_ID
    )
    async historyRequeue(
        params: unknown,
        sender: Caller
    ): Promise<DeliveryJob> {
        await this.requireTenantWideNotificationGrant(sender, 'update');
        return HistoryHandlers.historyRequeue(
            params,
            sender,
            this.outboxWorker
        );
    }

    // ── Email template library ───────────────────────────────────────

    @Component.Expose('EmailTemplate.List')
    @Component.CrudPermission('notifications', 'read')
    async emailTemplateList(params: unknown, sender: Caller) {
        return Tpl.emailTemplateList(params, sender);
    }

    @Component.Expose('EmailTemplate.Get')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async emailTemplateGet(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'read');
        return Tpl.emailTemplateGet(params, sender);
    }

    @Component.Expose('EmailTemplate.Create')
    @Component.CrudPermission('notifications', 'create')
    async emailTemplateCreate(params: unknown, sender: Caller) {
        return Tpl.emailTemplateCreate(params, sender, this.ext.audit);
    }

    @Component.Expose('EmailTemplate.Update')
    @Component.CrudPermission(
        'notifications',
        'update',
        NOT_A_DESTINATION_GROUP_ID
    )
    async emailTemplateUpdate(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'update');
        return Tpl.emailTemplateUpdate(params, sender, this.ext.audit);
    }

    @Component.Expose('EmailTemplate.Delete')
    @Component.CrudPermission(
        'notifications',
        'delete',
        NOT_A_DESTINATION_GROUP_ID
    )
    async emailTemplateDelete(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'delete');
        return Tpl.emailTemplateDelete(params, sender, this.ext.audit);
    }

    // ── Multi-channel message templates ──────────────────────────────

    @Component.NoAudit
    @Component.Expose('Template.List')
    @Component.CrudPermission('notifications', 'read')
    async messageTemplateList(params: unknown, sender: Caller) {
        return this.messageTemplateHandlers.messageTemplateList(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('Template.Get')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async messageTemplateGet(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'read');
        return this.messageTemplateHandlers.messageTemplateGet(params, sender);
    }

    @Component.Expose('Template.Create')
    @Component.CrudPermission('notifications', 'create')
    async messageTemplateCreate(params: unknown, sender: Caller) {
        return this.messageTemplateHandlers.messageTemplateCreate(
            params,
            sender
        );
    }

    @Component.Expose('Template.Update')
    @Component.CrudPermission(
        'notifications',
        'update',
        NOT_A_DESTINATION_GROUP_ID
    )
    async messageTemplateUpdate(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'update');
        return this.messageTemplateHandlers.messageTemplateUpdate(
            params,
            sender
        );
    }

    @Component.Expose('Template.Delete')
    @Component.CrudPermission(
        'notifications',
        'delete',
        NOT_A_DESTINATION_GROUP_ID
    )
    async messageTemplateDelete(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'delete');
        return this.messageTemplateHandlers.messageTemplateDelete(
            params,
            sender
        );
    }

    @Component.NoAudit
    @Component.Expose('EmailAsset.List')
    @Component.CrudPermission('notifications', 'read')
    async emailAssetList(params: unknown, sender: Caller) {
        return AssetHandlers.emailAssetList(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('EmailAsset.CreateUploadTicket')
    @Component.CheckPermissions(
        NotificationComponent.canCreateOrUpdateNotifications
    )
    async emailAssetCreateUploadTicket(params: unknown, sender: Caller) {
        return AssetHandlers.emailAssetCreateUploadTicket(params, sender);
    }

    @Component.NoAudit
    @Component.Expose('EmailAsset.Get')
    @Component.CrudPermission(
        'notifications',
        'read',
        NOT_A_DESTINATION_GROUP_ID
    )
    async emailAssetGet(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'read');
        return AssetHandlers.emailAssetGet(params, sender);
    }

    @Component.Expose('EmailAsset.Delete')
    @Component.CrudPermission(
        'notifications',
        'delete',
        NOT_A_DESTINATION_GROUP_ID
    )
    async emailAssetDelete(params: unknown, sender: Caller) {
        await this.requireTenantWideNotificationGrant(sender, 'delete');
        return AssetHandlers.emailAssetDelete(params, sender);
    }

    // Consent writes the channel's OAuth secret, so the channel is the resource.
    @Component.Expose('OAuth.Start')
    @Component.CrudPermission('integrations', 'update', (p) => p?.channelId)
    async oauthStart(params: unknown, sender: Caller) {
        return AssetHandlers.oauthStart(params, sender);
    }
}

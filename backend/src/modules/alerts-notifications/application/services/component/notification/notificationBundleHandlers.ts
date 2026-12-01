// Notification bundle validate/plan/apply plus native and external
// (Grafana / Alertmanager) import/export adapters.

import {requireOrganizationId} from '../../../../../../platform/rpc/scope';
import {validateOrThrow} from '../../../../../../platform/rpc/utils/validateOrThrow';
import {
    NOTIFICATION_BUNDLE_EXPORT_PARAMS_SCHEMA,
    NOTIFICATION_BUNDLE_IMPORT_EXTERNAL_PARAMS_SCHEMA,
    NOTIFICATION_BUNDLE_VALIDATE_PARAMS_SCHEMA
} from '../../../../../../types/api/notification';
import {identityAccess} from '../../../../../identity-access/public/facade/identityAccess.facade';
import {collectVirtualBundleSelectors} from '../../../utils/notificationBundle/virtualSelectors';
import {mapImportedVirtualAlertSubject} from '../../alert/virtualDeviceAlerts';
import {listOnCallSchedules} from '../../notification/OnCallScheduleStore';
import {listRoutingPolicies} from '../../notification/RoutingPolicyStore';
import {
    exportAlertmanagerConfig,
    importAlertmanagerConfig
} from '../../notificationBundle/adapters/alertmanager';
import {
    exportGrafanaProvisioning,
    importGrafanaProvisioning
} from '../../notificationBundle/adapters/grafana';
import {applyNotificationBundleImport} from '../../notificationBundle/applyImport';
import {listBundleChannels} from '../../notificationBundle/channelModel';
import {exportNotificationBundle} from '../../notificationBundle/exportNative';
import {planNotificationBundleImport} from '../../notificationBundle/planImport';
import {validateNotificationBundle} from '../../notificationBundle/schema';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {AlertsNotificationsExternalFacadesService} from './alertsNotificationsExternalFacades.service';

async function resolveVirtualSubjectMappings(
    organizationId: string,
    bundleInput: unknown
) {
    const bundle = validateNotificationBundle(bundleInput);
    const selectors = collectVirtualBundleSelectors(bundle);
    const uniqueSelectors = new Map(
        selectors.map((selector) => [selector.key, selector])
    );
    const entries = await Promise.all(
        [...uniqueSelectors.values()].map(async (selector) => [
            selector.key,
            await mapImportedVirtualAlertSubject({
                organizationId,
                deviceExternalId: selector.deviceExternalId,
                roleKey: selector.roleKey
            })
        ])
    );
    return Object.fromEntries(entries);
}

export async function validateBundle(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        bundle: unknown;
    }>(params, NOTIFICATION_BUNDLE_VALIDATE_PARAMS_SCHEMA);
    requireOrganizationId(sender, p);

    return {
        dryRun: true,
        bundle: validateNotificationBundle(p.bundle),
        warnings: []
    };
}

// Shared loading for plan + apply: fetch the existing destinations and resolve
// virtual-subject mappings. Validation stays inline in each handler so the v2
// handler ratchet can see it.
async function loadBundleImportContext(orgId: string, bundle: unknown) {
    const [existingChannels, existingRoutingPolicies, existingOnCallSchedules] =
        await Promise.all([
            listBundleChannels({organizationId: orgId}),
            listRoutingPolicies({organizationId: orgId, enabledOnly: false}),
            listOnCallSchedules({organizationId: orgId, enabledOnly: false})
        ]);
    const virtualSubjectMappings = await resolveVirtualSubjectMappings(
        orgId,
        bundle
    );
    return {
        existingChannels,
        existingRoutingPolicies,
        existingOnCallSchedules,
        virtualSubjectMappings
    };
}

export async function planBundleImport(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        bundle: unknown;
        channelMappings?: Record<string, number>;
    }>(params, NOTIFICATION_BUNDLE_VALIDATE_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    // The plan reveals which tenant objects and devices exist: the read side of ApplyImport.
    await identityAccess.requireTenantWideComponentPermission(
        sender,
        'notifications',
        'read'
    );
    await identityAccess.requireTenantWideComponentPermission(
        sender,
        'integrations',
        'read'
    );
    const ctx = await loadBundleImportContext(orgId, p.bundle);
    const planned = planNotificationBundleImport({
        bundle: p.bundle,
        existingChannels: ctx.existingChannels,
        existingRoutingPolicies: ctx.existingRoutingPolicies,
        existingOnCallSchedules: ctx.existingOnCallSchedules,
        channelMappings: p.channelMappings,
        virtualSubjectMappings: ctx.virtualSubjectMappings
    });

    return {dryRun: true, ...planned};
}

export async function applyBundleImport(
    params: unknown,
    sender: Caller,
    ext: AlertsNotificationsExternalFacadesService
) {
    const p = validateOrThrow<{
        organizationId?: string;
        bundle: unknown;
        channelMappings?: Record<string, number>;
    }>(params, NOTIFICATION_BUNDLE_VALIDATE_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    // Routing, on-call and existing channels are tenant-wide objects.
    await identityAccess.requireTenantWideComponentPermission(
        sender,
        'notifications',
        'update'
    );
    await identityAccess.requireTenantWideComponentPermission(
        sender,
        'integrations',
        'update'
    );
    const ctx = await loadBundleImportContext(orgId, p.bundle);
    const applied = await applyNotificationBundleImport(
        {
            organizationId: orgId,
            bundle: p.bundle,
            existingChannels: ctx.existingChannels,
            existingRoutingPolicies: ctx.existingRoutingPolicies,
            existingOnCallSchedules: ctx.existingOnCallSchedules,
            channelMappings: p.channelMappings ?? {},
            virtualSubjectMappings: ctx.virtualSubjectMappings
        },
        ext.integrationConfig
    );

    return {dryRun: false, ...applied};
}

export async function exportNativeBundle(
    params: unknown,
    sender: Caller,
    ext: AlertsNotificationsExternalFacadesService
) {
    const p = validateOrThrow<{
        organizationId?: string;
    }>(params, NOTIFICATION_BUNDLE_EXPORT_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);
    // Every channel, policy and schedule of the tenant: the read side of ApplyImport.
    await identityAccess.requireTenantWideComponentPermission(
        sender,
        'notifications',
        'read'
    );
    await identityAccess.requireTenantWideComponentPermission(
        sender,
        'integrations',
        'read'
    );
    const [channels, routingPolicies, onCallSchedules] = await Promise.all([
        listBundleChannels({organizationId: orgId}),
        listRoutingPolicies({
            organizationId: orgId,
            enabledOnly: false
        }),
        listOnCallSchedules({organizationId: orgId, enabledOnly: false})
    ]);

    return {
        dryRun: true,
        bundle: exportNotificationBundle(ext.integrationConfig, {
            channels,
            routingPolicies,
            onCallSchedules
        }),
        warnings: []
    };
}

export async function importGrafanaBundle(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        config: unknown;
    }>(params, NOTIFICATION_BUNDLE_IMPORT_EXTERNAL_PARAMS_SCHEMA);
    requireOrganizationId(sender, p);

    return {dryRun: true, ...importGrafanaProvisioning(p.config)};
}

export async function importAlertmanagerBundle(
    params: unknown,
    sender: Caller
) {
    const p = validateOrThrow<{
        organizationId?: string;
        config: unknown;
    }>(params, NOTIFICATION_BUNDLE_IMPORT_EXTERNAL_PARAMS_SCHEMA);
    requireOrganizationId(sender, p);

    return {dryRun: true, ...importAlertmanagerConfig(p.config)};
}

export async function exportGrafanaBundle(params: unknown, sender: Caller) {
    const p = validateOrThrow<{
        organizationId?: string;
        bundle: unknown;
    }>(params, NOTIFICATION_BUNDLE_VALIDATE_PARAMS_SCHEMA);
    requireOrganizationId(sender, p);

    return {dryRun: true, ...exportGrafanaProvisioning(p.bundle)};
}

export async function exportAlertmanagerBundle(
    params: unknown,
    sender: Caller
) {
    const p = validateOrThrow<{
        organizationId?: string;
        bundle: unknown;
    }>(params, NOTIFICATION_BUNDLE_VALIDATE_PARAMS_SCHEMA);
    requireOrganizationId(sender, p);

    return {dryRun: true, ...exportAlertmanagerConfig(p.bundle)};
}

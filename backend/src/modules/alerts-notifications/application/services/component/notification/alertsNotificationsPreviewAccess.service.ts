import {Injectable} from '@nestjs/common';

import {requireOrganizationId} from '../../../../../../platform/rpc/scope';
import {IdentityAccessFacade} from '../../../../../identity-access/public/facade/identityAccess.facade';
import {requireAlertReadable} from '../AlertComponent';

import type {Caller} from '../../../../../../platform/rpc/Caller';

interface PreviewSources {
    organizationId?: string;
    sampleAlertId?: unknown;
    channelId?: unknown;
    emailTemplateId?: unknown;
}

/** Checks the sources a notification preview reads before the preview loads them. */
export interface AlertsNotificationsPreviewAccessContract {
    requirePreviewSourcesReadable(
        sender: Caller,
        params: unknown
    ): Promise<void>;
}

@Injectable()
export class AlertsNotificationsPreviewAccessService
    implements AlertsNotificationsPreviewAccessContract
{
    constructor(private readonly identityAccess: IdentityAccessFacade) {}

    // A preview may load a real alert, a channel's templates or a library
    // template; each is checked as the resource it is before the preview reads it.
    async requirePreviewSourcesReadable(
        sender: Caller,
        params: unknown
    ): Promise<void> {
        const p = (params ?? {}) as PreviewSources;
        if (typeof p.sampleAlertId === 'number') {
            await requireAlertReadable(
                this.identityAccess,
                sender,
                requireOrganizationId(sender, p),
                p.sampleAlertId
            );
        }
        if (typeof p.channelId === 'number') {
            await this.identityAccess.requireComponentPermissionAsync(
                sender,
                'integrations',
                'read',
                p.channelId
            );
        }
        if (typeof p.emailTemplateId === 'number') {
            // Library templates belong to the whole tenant: a grant narrowed to
            // some destination groups never reaches one.
            await this.identityAccess.requireTenantWideComponentPermission(
                sender,
                'notifications',
                'read'
            );
        }
    }
}

// Forwarding facade: what alerts-notifications, organization and organization-lifecycle call on the Zitadel service. It holds the one Nest ZitadelService instance and keeps no state of its own.
import {Injectable} from '@nestjs/common';

import {ZitadelService} from '../../application/services/zitadel/ZitadelService';

@Injectable()
export class IdentityAccessZitadelFacade {
    constructor(private readonly zitadel: ZitadelService) {}

    /** Forwards to ZitadelService.getMessageText. */
    public getMessageText(
        ...args: Parameters<ZitadelService['getMessageText']>
    ): ReturnType<ZitadelService['getMessageText']> {
        return this.zitadel.getMessageText(...args);
    }

    /** Forwards to ZitadelService.getMessageTextDefault. */
    public getMessageTextDefault(
        ...args: Parameters<ZitadelService['getMessageTextDefault']>
    ): ReturnType<ZitadelService['getMessageTextDefault']> {
        return this.zitadel.getMessageTextDefault(...args);
    }

    /** Forwards to ZitadelService.setMessageText. */
    public setMessageText(
        ...args: Parameters<ZitadelService['setMessageText']>
    ): ReturnType<ZitadelService['setMessageText']> {
        return this.zitadel.setMessageText(...args);
    }

    /** Forwards to ZitadelService.resetMessageText. */
    public resetMessageText(
        ...args: Parameters<ZitadelService['resetMessageText']>
    ): ReturnType<ZitadelService['resetMessageText']> {
        return this.zitadel.resetMessageText(...args);
    }

    /** Forwards to ZitadelService.getNotificationPolicy. */
    public getNotificationPolicy(
        ...args: Parameters<ZitadelService['getNotificationPolicy']>
    ): ReturnType<ZitadelService['getNotificationPolicy']> {
        return this.zitadel.getNotificationPolicy(...args);
    }

    /** Forwards to ZitadelService.setNotificationPolicy. */
    public setNotificationPolicy(
        ...args: Parameters<ZitadelService['setNotificationPolicy']>
    ): ReturnType<ZitadelService['setNotificationPolicy']> {
        return this.zitadel.setNotificationPolicy(...args);
    }

    /** Forwards to ZitadelService.resetNotificationPolicy. */
    public resetNotificationPolicy(
        ...args: Parameters<ZitadelService['resetNotificationPolicy']>
    ): ReturnType<ZitadelService['resetNotificationPolicy']> {
        return this.zitadel.resetNotificationPolicy(...args);
    }

    /** Forwards to ZitadelService.getLabelPolicy. */
    public getLabelPolicy(
        ...args: Parameters<ZitadelService['getLabelPolicy']>
    ): ReturnType<ZitadelService['getLabelPolicy']> {
        return this.zitadel.getLabelPolicy(...args);
    }

    /** Forwards to ZitadelService.getLabelPolicyPreview. */
    public getLabelPolicyPreview(
        ...args: Parameters<ZitadelService['getLabelPolicyPreview']>
    ): ReturnType<ZitadelService['getLabelPolicyPreview']> {
        return this.zitadel.getLabelPolicyPreview(...args);
    }

    /** Forwards to ZitadelService.getLabelPolicyDefault. */
    public getLabelPolicyDefault(
        ...args: Parameters<ZitadelService['getLabelPolicyDefault']>
    ): ReturnType<ZitadelService['getLabelPolicyDefault']> {
        return this.zitadel.getLabelPolicyDefault(...args);
    }

    /** Forwards to ZitadelService.setLabelPolicy. */
    public setLabelPolicy(
        ...args: Parameters<ZitadelService['setLabelPolicy']>
    ): ReturnType<ZitadelService['setLabelPolicy']> {
        return this.zitadel.setLabelPolicy(...args);
    }

    /** Forwards to ZitadelService.activateLabelPolicy. */
    public activateLabelPolicy(
        ...args: Parameters<ZitadelService['activateLabelPolicy']>
    ): ReturnType<ZitadelService['activateLabelPolicy']> {
        return this.zitadel.activateLabelPolicy(...args);
    }

    /** Forwards to ZitadelService.resetLabelPolicy. */
    public resetLabelPolicy(
        ...args: Parameters<ZitadelService['resetLabelPolicy']>
    ): ReturnType<ZitadelService['resetLabelPolicy']> {
        return this.zitadel.resetLabelPolicy(...args);
    }

    /** Forwards to ZitadelService.setLabelLogo. */
    public setLabelLogo(
        ...args: Parameters<ZitadelService['setLabelLogo']>
    ): ReturnType<ZitadelService['setLabelLogo']> {
        return this.zitadel.setLabelLogo(...args);
    }

    /** Forwards to ZitadelService.deleteLabelLogo. */
    public deleteLabelLogo(
        ...args: Parameters<ZitadelService['deleteLabelLogo']>
    ): ReturnType<ZitadelService['deleteLabelLogo']> {
        return this.zitadel.deleteLabelLogo(...args);
    }

    /** Forwards to ZitadelService.setLabelIcon. */
    public setLabelIcon(
        ...args: Parameters<ZitadelService['setLabelIcon']>
    ): ReturnType<ZitadelService['setLabelIcon']> {
        return this.zitadel.setLabelIcon(...args);
    }

    /** Forwards to ZitadelService.deleteLabelIcon. */
    public deleteLabelIcon(
        ...args: Parameters<ZitadelService['deleteLabelIcon']>
    ): ReturnType<ZitadelService['deleteLabelIcon']> {
        return this.zitadel.deleteLabelIcon(...args);
    }

    /** Forwards to ZitadelService.setLabelFont. */
    public setLabelFont(
        ...args: Parameters<ZitadelService['setLabelFont']>
    ): ReturnType<ZitadelService['setLabelFont']> {
        return this.zitadel.setLabelFont(...args);
    }

    /** Forwards to ZitadelService.deleteLabelFont. */
    public deleteLabelFont(
        ...args: Parameters<ZitadelService['deleteLabelFont']>
    ): ReturnType<ZitadelService['deleteLabelFont']> {
        return this.zitadel.deleteLabelFont(...args);
    }

    /** Forwards to ZitadelService.getCustomMailTemplate. */
    public getCustomMailTemplate(
        ...args: Parameters<ZitadelService['getCustomMailTemplate']>
    ): ReturnType<ZitadelService['getCustomMailTemplate']> {
        return this.zitadel.getCustomMailTemplate(...args);
    }

    /** Forwards to ZitadelService.setCustomMailTemplate. */
    public setCustomMailTemplate(
        ...args: Parameters<ZitadelService['setCustomMailTemplate']>
    ): ReturnType<ZitadelService['setCustomMailTemplate']> {
        return this.zitadel.setCustomMailTemplate(...args);
    }

    /** Forwards to ZitadelService.resetCustomMailTemplate. */
    public resetCustomMailTemplate(
        ...args: Parameters<ZitadelService['resetCustomMailTemplate']>
    ): ReturnType<ZitadelService['resetCustomMailTemplate']> {
        return this.zitadel.resetCustomMailTemplate(...args);
    }

    /** Forwards to ZitadelService.purgeOrganizationFleetAuthorizations. */
    public purgeOrganizationFleetAuthorizations(
        ...args: Parameters<
            ZitadelService['purgeOrganizationFleetAuthorizations']
        >
    ): ReturnType<ZitadelService['purgeOrganizationFleetAuthorizations']> {
        return this.zitadel.purgeOrganizationFleetAuthorizations(...args);
    }
}

// Notification channels plus email rendering and preview.

import {Injectable} from '@nestjs/common';

import * as PostgresProvider from '../../../../../../platform/database/PostgresProvider';
import {requireOrganizationId} from '../../../../../../platform/rpc/scope';
import RpcError from '../../../../../../platform/rpc/types/RpcError';
import {toIso} from '../../../../../../platform/rpc/utils/pgRows';
import {validateOrThrow} from '../../../../../../platform/rpc/utils/validateOrThrow';
import {
    type AlertRuleKind,
    type AlertSourceType,
    publicAlertSourceType,
    type StoredAlertSourceType
} from '../../../../../../types/api/alert';
import {
    type EmailAttachment,
    NOTIFICATION_RENDER_EMAIL_PREVIEW_PARAMS_SCHEMA
} from '../../../../../../types/api/notification';
import {OrganizationFacade} from '../../../../../organization/public/facade/organization.facade';
import {sampleTemplateContext} from '../../alert/templateContext';
import {EmailTemplate} from '../../delivery/adapters/emailTemplate';
import {AttachmentProbe} from '../../delivery/attachmentProbe';
import {parseEmailAttachments} from '../../delivery/emailAttachments';
import {EmailTemplateResolver} from '../../delivery/emailTemplateResolver';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {DeliveryPayload} from '../../../types/delivery/types';

export async function samplePayload(
    organization: OrganizationFacade,
    orgId: string,
    p: {
        sampleAlertId?: number;
        ruleKind?: AlertRuleKind;
        ruleName?: string;
    }
): Promise<DeliveryPayload> {
    const profile = await organization.getOrganizationProfile(orgId);
    const presentation = {
        locale: profile.localeDefault,
        timeZone: profile.timezoneDefault
    };
    if (p.sampleAlertId) {
        const res = await PostgresProvider.callMethod(
            'notifications.fn_alert_instance_get',
            {p_organization_id: orgId, p_id: p.sampleAlertId}
        );
        const row = res?.rows?.[0] as
            | {
                  id: number;
                  rule_id: number;
                  rule_kind: AlertRuleKind;
                  state: 'active' | 'acknowledged' | 'resolved';
                  severity: 'info' | 'warning' | 'critical';
                  source_subject_type: StoredAlertSourceType;
                  source_subject_id: string;
                  title: string;
                  message: string;
                  active_since: Date | string;
                  last_triggered_at: Date | string;
              }
            | undefined;
        if (!row) throw RpcError.NotFound('alert_instance', p.sampleAlertId);
        return {
            title: row.title,
            message: row.message,
            severity: row.severity,
            organizationId: orgId,
            ...presentation,
            alertId: row.id,
            ruleId: row.rule_id,
            ruleName: p.ruleName ?? 'Rule',
            ruleKind: row.rule_kind,
            state: row.state,
            firedAt: toIso(row.last_triggered_at) ?? '',
            activeSince: toIso(row.active_since) ?? '',
            source: {
                subjectType: publicAlertSourceType(row.source_subject_type),
                subjectId: row.source_subject_id
            }
        };
    }
    // Synthesized — same sample contexts the token catalog uses.
    const ctx = sampleTemplateContext(p.ruleKind, p.ruleName) as {
        alert: {
            id: number;
            title: string;
            message: string;
            severity: 'info' | 'warning' | 'critical';
            state: 'active' | 'acknowledged' | 'resolved';
            source: {type: AlertSourceType; id: string};
            firedAt: string;
            activeSince: string;
        };
        rule: {id: number; name: string; kind: AlertRuleKind};
    };
    return {
        title: ctx.alert.title,
        message: ctx.alert.message,
        severity: ctx.alert.severity,
        organizationId: orgId,
        ...presentation,
        alertId: ctx.alert.id,
        ruleId: ctx.rule.id,
        ruleName: ctx.rule.name,
        ruleKind: ctx.rule.kind,
        state: ctx.alert.state,
        firedAt: ctx.alert.firedAt,
        activeSince: ctx.alert.activeSince,
        source: {
            subjectType: ctx.alert.source.type,
            subjectId: ctx.alert.source.id
        }
    };
}

/** What NotificationChannelHandlers offers its takers. */
export interface NotificationChannelHandlersContract
    extends Pick<NotificationChannelHandlers, 'renderEmailPreview'> {}

@Injectable()
export class NotificationChannelHandlers
    implements NotificationChannelHandlersContract
{
    constructor(
        private readonly emailTemplateResolver: EmailTemplateResolver,
        private readonly emailTemplate: EmailTemplate,
        private readonly attachmentProbe: AttachmentProbe,
        private readonly organization: OrganizationFacade
    ) {}

    // Inline > emailTemplateId > channelId. Explicit inline fields always win.
    private async resolvePreviewTemplates(
        orgId: string,
        p: {
            channelId?: number;
            emailTemplateId?: number;
            subjectTemplate?: string;
            htmlTemplate?: string;
            textTemplate?: string;
            attachments?: EmailAttachment[];
        }
    ): Promise<{
        subjectTemplate?: string;
        htmlTemplate?: string;
        textTemplate?: string;
        attachments: EmailAttachment[];
    }> {
        let subjectTemplate = p.subjectTemplate;
        let htmlTemplate = p.htmlTemplate;
        let textTemplate = p.textTemplate;
        let attachments = p.attachments;

        if (p.emailTemplateId != null) {
            const merged =
                await this.emailTemplateResolver.resolveEmailTemplateConfig(
                    {emailTemplateId: p.emailTemplateId},
                    orgId
                );
            if (subjectTemplate === undefined) {
                subjectTemplate = merged.subjectTemplate as string | undefined;
            }
            if (htmlTemplate === undefined) {
                htmlTemplate = merged.htmlTemplate as string | undefined;
            }
            if (textTemplate === undefined) {
                textTemplate = merged.textTemplate as string | undefined;
            }
            if (attachments === undefined) {
                attachments = parseEmailAttachments(merged.attachments);
            }
        }

        if (
            p.channelId &&
            subjectTemplate === undefined &&
            htmlTemplate === undefined &&
            textTemplate === undefined &&
            attachments === undefined
        ) {
            const channel = await this.fetchEmailChannelTemplates(
                orgId,
                p.channelId
            );
            subjectTemplate = channel.subjectTemplate;
            htmlTemplate = channel.htmlTemplate;
            textTemplate = channel.textTemplate;
            attachments = channel.attachments;
        }

        return {
            subjectTemplate,
            htmlTemplate,
            textTemplate,
            attachments: attachments ?? []
        };
    }

    private async fetchEmailChannelTemplates(
        orgId: string,
        channelId: number
    ): Promise<{
        subjectTemplate?: string;
        htmlTemplate?: string;
        textTemplate?: string;
        attachments: EmailAttachment[];
    }> {
        const res = await PostgresProvider.callMethod(
            'notifications.fn_channel_get',
            {p_organization_id: orgId, p_id: channelId}
        );
        const row = res?.rows?.[0] as
            | {provider?: string; config?: Record<string, unknown>}
            | undefined;
        if (!row) throw RpcError.NotFound('channel', channelId);
        if (row.provider !== 'email_smtp') {
            throw RpcError.InvalidParams(
                `RenderEmailPreview: channel ${channelId} is not an email_smtp channel`
            );
        }
        // Same precedence as delivery: library template first, inline overrides.
        const cfg = await this.emailTemplateResolver.resolveEmailTemplateConfig(
            row.config ?? {},
            orgId
        );
        const str = (k: string) =>
            typeof cfg[k] === 'string' ? (cfg[k] as string) : undefined;
        return {
            subjectTemplate: str('subjectTemplate'),
            htmlTemplate: str('htmlTemplate'),
            textTemplate: str('textTemplate'),
            attachments: parseEmailAttachments(cfg.attachments)
        };
    }

    async renderEmailPreview(params: unknown, sender: Caller) {
        const p = validateOrThrow<{
            organizationId?: string;
            channelId?: number;
            emailTemplateId?: number;
            subjectTemplate?: string;
            htmlTemplate?: string;
            textTemplate?: string;
            attachments?: EmailAttachment[];
            sampleAlertId?: number;
            ruleKind?: AlertRuleKind;
            ruleName?: string;
        }>(params, NOTIFICATION_RENDER_EMAIL_PREVIEW_PARAMS_SCHEMA);
        const orgId = requireOrganizationId(sender, p);

        const resolved = await this.resolvePreviewTemplates(orgId, p);
        const payload = await samplePayload(this.organization, orgId, p);
        const rendered = this.emailTemplate.renderEmail(
            payload,
            resolved.htmlTemplate,
            resolved.textTemplate
        );
        // Probe attachment URLs / asset refs in parallel so the UI can
        // flag broken logos before the operator saves the template.
        const probed = await this.attachmentProbe.probeAttachments(
            resolved.attachments,
            orgId
        );
        return {
            subject: this.emailTemplate.renderSubject(
                payload,
                resolved.subjectTemplate
            ),
            html: rendered.html,
            text: rendered.text,
            missingTokens: rendered.missingTokens,
            truncated: rendered.truncated,
            attachments: probed
        };
    }
}

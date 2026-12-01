// Alert-template rendering RPC: renders a message template against a sample or real alert context.

import {requireOrganizationId} from '../../../../../../platform/rpc/scope';
import {validateOrThrow} from '../../../../../../platform/rpc/utils/validateOrThrow';
import {NOTIFICATION_RENDER_TEMPLATE_PARAMS_SCHEMA} from '../../../../../../types/api/notification';
import {
    buildDeliveryContext,
    sampleTemplateContext
} from '../../alert/templateContext';
import {renderTemplate, TEMPLATE_TOKENS} from '../../alert/templateRenderer';
import {samplePayload} from './notificationChannelHandlers';

import type {Caller} from '../../../../../../platform/rpc/Caller';
import type {AlertRuleKind} from '../../../../../../types/api/alert';
import type {OrganizationFacade} from '../../../../../organization/public/facade/organization.facade';

async function contextFromAlert(
    organization: OrganizationFacade,
    organizationId: string,
    alertId: number,
    ruleName: string | undefined
): Promise<Record<string, unknown>> {
    // One DB read + one mapping — same primitive the email preview uses.
    const payload = await samplePayload(organization, organizationId, {
        sampleAlertId: alertId,
        ruleName
    });
    return buildDeliveryContext(payload);
}

export async function renderTemplateRpc(
    params: unknown,
    sender: Caller,
    organization: OrganizationFacade
) {
    const p = validateOrThrow<{
        organizationId?: string;
        template: string;
        sampleAlertId?: number;
        ruleKind?: AlertRuleKind;
        ruleName?: string;
    }>(params, NOTIFICATION_RENDER_TEMPLATE_PARAMS_SCHEMA);
    const orgId = requireOrganizationId(sender, p);

    const context = p.sampleAlertId
        ? await contextFromAlert(
              organization,
              orgId,
              p.sampleAlertId,
              p.ruleName
          )
        : sampleTemplateContext(p.ruleKind, p.ruleName);

    const result = renderTemplate(p.template, context);
    return {
        rendered: result.rendered,
        missingTokens: result.missingTokens,
        truncated: result.truncated,
        tokens: [...TEMPLATE_TOKENS]
    };
}

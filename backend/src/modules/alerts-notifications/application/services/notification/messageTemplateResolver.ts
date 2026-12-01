// Loads + caches a rule's message template for the delivery path. Cache is
// invalidated by Template.Update / Template.Delete and bounded with a short
// TTL so a freed template can't pin memory.

import {Injectable} from '@nestjs/common';

import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {getMessageTemplate} from './MessageTemplateStore';
import {
    isStandardMessageTemplateId,
    standardResolvedMessageTemplate
} from './standardMessageTemplate';

import type {ResolvedMessageTemplate} from '../../types/delivery/types';

/** What MessageTemplateResolver offers its takers. */
export interface MessageTemplateResolverContract
    extends Pick<
        MessageTemplateResolver,
        'resolveMessageTemplate' | 'invalidateMessageTemplate'
    > {}

@Injectable()
export class MessageTemplateResolver
    implements MessageTemplateResolverContract
{
    private readonly cache = new BoundedMap<
        string,
        ResolvedMessageTemplate | null
    >({
        maxSize: 500,
        ttlMs: 60_000
    });

    private readonly key = (organizationId: string, id: number): string =>
        `${organizationId}:${id}`;

    async resolveMessageTemplate(
        organizationId: string,
        templateId: number | null
    ): Promise<ResolvedMessageTemplate | null> {
        if (templateId == null) return null;
        if (isStandardMessageTemplateId(templateId)) {
            return standardResolvedMessageTemplate();
        }
        const k = this.key(organizationId, templateId);
        const cached = this.cache.get(k);
        if (cached !== undefined) return cached;
        const template = await getMessageTemplate(organizationId, templateId);
        const resolved: ResolvedMessageTemplate | null = template
            ? {bodies: template.bodies, fallbackText: template.fallbackText}
            : null;
        this.cache.set(k, resolved);
        return resolved;
    }

    invalidateMessageTemplate(
        organizationId: string,
        templateId: number
    ): void {
        this.cache.delete(this.key(organizationId, templateId));
    }
}

import {Injectable} from '@nestjs/common';

import {readyComposerOwnership} from '../ports/composerOwnership.slot';

// Ownership projection: `_attrs.owner` → parent+role on every entity.

import {getLogger} from '../../../../../platform/shared/services/logging/logger';
import {boundedLogDedupeSet} from '../../../../../platform/shared/utils/boundedLogDedupeSet';

// Real I/O included so PLC switches/inputs surface with parent+role too.
export const SERVICE_GROUPABLE_TYPES: readonly string[] = [
    'boolean',
    'number',
    'text',
    'enum',
    'button',
    'object',
    'switch',
    'input',
    'cover',
    'light',
    'cct',
    'rgb',
    'rgbw',
    'rgbcct',
    'em',
    'em1',
    'pm1',
    'voltmeter',
    'temperature',
    'humidity'
];

export interface OwnershipProjection {
    parent?: string;
    role?: string;
}

interface ProjectOwnershipInput {
    componentConfig: unknown;
    deviceShellyID: string;
}

interface PartitionInput {
    deviceStatus: Record<string, unknown>;
    deviceConfig: Record<string, unknown>;
    // Carried into warn-dedupe keys so per-device anomalies surface.
    deviceShellyID: string;
}

export interface ServiceGroup {
    serviceKey: string;
    components: Record<string, string>;
}

interface AddOwnedInput {
    config: unknown;
    componentKey: string;
    groups: Map<string, Record<string, string>>;
    deviceShellyID: string;
}

interface RoleCollisionInput {
    input: AddOwnedInput;
    serviceKey: string;
    role: string;
    previousKey: string;
}

interface ParsedOwner {
    type: string;
    id: string;
}

interface AttrsBag {
    owner?: unknown;
    role?: unknown;
}

/** What ComposerOwnership offers its takers. */
export interface ComposerOwnershipContract
    extends Pick<
        ComposerOwnership,
        | 'projectOwnership'
        | 'partitionServiceOwnedComponents'
        | 'serviceOwnedKeys'
    > {}

@Injectable()
export class ComposerOwnership implements ComposerOwnershipContract {
    private readonly logger = getLogger('composerOwnership');

    private readonly loggedOwnershipAnomalies = boundedLogDedupeSet();

    projectOwnership(input: ProjectOwnershipInput): OwnershipProjection {
        const attrs = this.readAttrs(input.componentConfig);
        if (!attrs) return {};
        const owner = this.parseOwnerKey(attrs.owner);
        if (!owner) return {};
        const out: OwnershipProjection = {
            parent: `${input.deviceShellyID}_${owner.id}:${owner.type}`
        };
        if (typeof attrs.role === 'string') out.role = attrs.role;
        return out;
    }

    // One ServiceGroup per distinct service — multi-service XT1 devices stop
    // collapsing into a single bag.
    partitionServiceOwnedComponents(input: PartitionInput): ServiceGroup[] {
        const groups = new Map<string, Record<string, string>>();
        for (const type of SERVICE_GROUPABLE_TYPES) {
            for (const key of this.instanceKeysOfType(
                type,
                input.deviceStatus,
                input.deviceConfig
            )) {
                this.addServiceOwnedComponent({
                    config: input.deviceConfig[key],
                    componentKey: key,
                    groups,
                    deviceShellyID: input.deviceShellyID
                });
            }
        }
        return Array.from(groups, ([serviceKey, components]) => ({
            serviceKey,
            components
        }));
    }

    private addServiceOwnedComponent(input: AddOwnedInput): void {
        const attrs = this.readAttrs(input.config);
        const owner = this.parseOwnerKey(attrs?.owner);
        if (owner?.type !== 'service') return;
        if (typeof attrs?.role !== 'string') {
            this.warnMissingRole(input);
            return;
        }
        const serviceKey = `service:${owner.id}`;
        const existing = input.groups.get(serviceKey) ?? {};
        if (existing[attrs.role]) {
            this.warnRoleCollision({
                input,
                serviceKey,
                role: attrs.role,
                previousKey: existing[attrs.role]
            });
        }
        existing[attrs.role] = input.componentKey;
        input.groups.set(serviceKey, existing);
    }

    private warnMissingRole(input: AddOwnedInput): void {
        const key = `missing-role|${input.deviceShellyID}|${input.componentKey}`;
        if (this.loggedOwnershipAnomalies.has(key)) return;
        this.loggedOwnershipAnomalies.record(key);
        this.logger.warn(
            'Service-owned component %s on %s has no _attrs.role — skipped',
            input.componentKey,
            input.deviceShellyID
        );
    }

    private warnRoleCollision(c: RoleCollisionInput): void {
        const key = `collision|${c.input.deviceShellyID}|${c.serviceKey}|${c.role}`;
        if (this.loggedOwnershipAnomalies.has(key)) return;
        this.loggedOwnershipAnomalies.record(key);
        this.logger.warn(
            'Device %s service %s already owns role "%s" via %s; replacing with %s',
            c.input.deviceShellyID,
            c.serviceKey,
            c.role,
            c.previousKey,
            c.input.componentKey
        );
    }

    // Used to skip owned keys in the virtual-composer pass.
    serviceOwnedKeys(groups: readonly ServiceGroup[]): Set<string> {
        const out = new Set<string>();
        for (const g of groups)
            for (const key of Object.values(g.components)) out.add(key);
        return out;
    }

    private parseOwnerKey(raw: unknown): ParsedOwner | undefined {
        if (typeof raw !== 'string') return undefined;
        const colon = raw.indexOf(':');
        if (colon === -1) return undefined;
        return {type: raw.slice(0, colon), id: raw.slice(colon + 1)};
    }

    private readAttrs(cfg: unknown): AttrsBag | undefined {
        if (!cfg || typeof cfg !== 'object') return undefined;
        const attrs = (cfg as {_attrs?: unknown})._attrs;
        if (!attrs || typeof attrs !== 'object') return undefined;
        return attrs as AttrsBag;
    }

    // Union keys across sources: service-owned virtual components live in Config
    // from creation but stay out of Status until first write, so read both.
    private instanceKeysOfType(
        type: string,
        ...sources: Record<string, unknown>[]
    ): string[] {
        const prefix = `${type}:`;
        const seen = new Set<string>();
        for (const src of sources) {
            if (!src || typeof src !== 'object') continue;
            for (const k in src) if (k.startsWith(prefix)) seen.add(k);
        }
        return [...seen];
    }
}

export function projectOwnership(
    ...args: Parameters<ComposerOwnership['projectOwnership']>
): ReturnType<ComposerOwnership['projectOwnership']> {
    return readyComposerOwnership().projectOwnership(...args);
}

export function partitionServiceOwnedComponents(
    ...args: Parameters<ComposerOwnership['partitionServiceOwnedComponents']>
): ReturnType<ComposerOwnership['partitionServiceOwnedComponents']> {
    return readyComposerOwnership().partitionServiceOwnedComponents(...args);
}

export function serviceOwnedKeys(
    ...args: Parameters<ComposerOwnership['serviceOwnedKeys']>
): ReturnType<ComposerOwnership['serviceOwnedKeys']> {
    return readyComposerOwnership().serviceOwnedKeys(...args);
}

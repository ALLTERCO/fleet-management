// Composer registry — each entity type self-registers, readers look up by type.

import {Injectable} from '@nestjs/common';

import {envStr} from '../../../../../platform/config/envReader';

interface BaseComposerEntry {
    componentType: string;
    title: string;
    // FM_DISABLE_BETA_COMPONENTS hides entries from getComposer + knownEntityTypes.
    beta?: boolean;
}
// role = control-capability; shellyNamespace = action-routing target. Two
// independent things: an actuator commands an output; a sensor doesn't, but may
// still expose maintenance methods (bm/pm1 ResetCounters) that need a target.
export interface ActuatorComposerEntry extends BaseComposerEntry {
    role: 'actuator';
    shellyNamespace: string;
}
export interface SensorComposerEntry extends BaseComposerEntry {
    role: 'sensor';
    shellyNamespace?: string;
}
export type ComposerEntry = ActuatorComposerEntry | SensorComposerEntry;

function parseDisabledBetaTypes(): Set<string> {
    const raw = envStr('FM_DISABLE_BETA_COMPONENTS', '');
    if (!raw) return new Set();
    return new Set(raw.split(',').map((s) => s.trim()));
}

/** What ComposerRegistry offers its takers. */
export interface ComposerRegistryContract
    extends Pick<
        ComposerRegistry,
        | 'registerComposer'
        | 'getComposer'
        | 'knownEntityTypes'
        | 'shellyNamespaceForEntityType'
    > {}

@Injectable()
export class ComposerRegistry implements ComposerRegistryContract {
    private readonly ENTRIES = new Map<string, ComposerEntry>();

    private disabledBetaTypes: Set<string> | undefined;

    registerComposer(entry: ComposerEntry): void {
        if (this.ENTRIES.has(entry.componentType)) {
            throw new Error(
                `composer already registered for type '${entry.componentType}'`
            );
        }
        this.ENTRIES.set(entry.componentType, entry);
    }

    getComposer(componentType: string): ComposerEntry | undefined {
        const entry = this.ENTRIES.get(componentType);
        if (!entry) return undefined;
        if (entry.beta && this.isBetaDisabled(componentType)) return undefined;
        return entry;
    }

    knownEntityTypes(): readonly string[] {
        const out: string[] = [];
        for (const [type, entry] of this.ENTRIES) {
            if (entry.beta && this.isBetaDisabled(type)) continue;
            out.push(type);
        }
        return out;
    }

    shellyNamespaceForEntityType(componentType: string): string | undefined {
        // Routing target, independent of control/sensor role.
        return this.getComposer(componentType)?.shellyNamespace;
    }

    private isBetaDisabled(componentType: string): boolean {
        if (this.disabledBetaTypes === undefined) {
            this.disabledBetaTypes = parseDisabledBetaTypes();
        }
        return this.disabledBetaTypes.has(componentType);
    }
}

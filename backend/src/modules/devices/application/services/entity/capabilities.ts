// Entity-type registry — derived from self-registered composers.

import {Injectable} from '@nestjs/common';

import {ComposerRegistry} from './composerRegistry';
import {ComposerSeed} from './composerSeed';

/** What Capabilities offers its takers. */
export interface CapabilitiesContract
    extends Pick<
        Capabilities,
        | 'REGISTERED_ENTITY_TYPES'
        | 'ENTITY_TYPE_TO_SHELLY_COMPONENT'
        | 'listRegisteredEntityTypes'
        | 'shellyComponentForEntityType'
    > {}

@Injectable()
export class Capabilities implements CapabilitiesContract {
    readonly REGISTERED_ENTITY_TYPES: readonly string[];

    readonly ENTITY_TYPE_TO_SHELLY_COMPONENT: Readonly<Record<string, string>>;

    constructor(
        private readonly registry: ComposerRegistry,
        seed: ComposerSeed
    ) {
        // Both snapshots below read the registry, so it is seeded first.
        seed.seedComposerRegistry();
        this.REGISTERED_ENTITY_TYPES = Object.freeze([
            ...registry.knownEntityTypes()
        ]);
        this.ENTITY_TYPE_TO_SHELLY_COMPONENT = Object.freeze(
            this.buildEntityTypeNamespaceMap()
        );
    }

    listRegisteredEntityTypes(): string[] {
        return [...this.REGISTERED_ENTITY_TYPES].sort();
    }

    shellyComponentForEntityType(type: string): string | undefined {
        return this.registry.shellyNamespaceForEntityType(type);
    }

    private buildEntityTypeNamespaceMap(): Record<string, string> {
        const out: Record<string, string> = {};
        for (const type of this.registry.knownEntityTypes()) {
            const ns = this.registry.shellyNamespaceForEntityType(type);
            if (ns) out[type] = ns;
        }
        return out;
    }
}

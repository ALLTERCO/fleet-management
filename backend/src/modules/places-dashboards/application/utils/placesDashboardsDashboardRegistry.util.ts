import type {ScopeDevice} from '../types/placesDashboardsDashboardRegistry.types';

// Injected lookup keeps this pure, so count-and-omit-on-miss is testable alone
export function collectScopeEntities(
    shellyIDs: string[],
    wanted: Set<string>,
    lookup: (shellyID: string) => ScopeDevice | undefined
): {
    entities: Array<{deviceId: number; subId: string; type: string}>;
    missingDevices: number;
} {
    const entities: Array<{deviceId: number; subId: string; type: string}> = [];
    let missingDevices = 0;
    for (const shellyID of shellyIDs) {
        const dev = lookup(shellyID);
        if (!dev) {
            missingDevices++;
            continue;
        }
        for (const entity of dev.entities) {
            if (!wanted.has(entity.type)) continue;
            entities.push({
                deviceId: dev.id,
                subId: String(entity.id),
                type: entity.type
            });
        }
    }
    return {entities, missingDevices};
}

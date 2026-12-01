import {FIELD_GROUP_ORDER, fieldMetaFor} from './location/fieldMeta.utils';
import {LOCATION_KIND_FIELD_SCHEMAS} from './location/kindSchemas.utils';

import type {LocationKind} from '@contracts/location';
import type {
    FieldDescriptor,
    FieldGroup
} from '../types/placesDashboardsFieldMeta.types';
import type {LocationKindDescriptor} from '../types/placesDashboardsKindDescriptors.types';

/** Fields that cascade down the tree (child inherits if unset). */
const INHERITABLE = [
    'timezone',
    'countryCode',
    'currency',
    'regulatoryZone',
    'address',
    'complianceTags'
] as const;

function inheritablesAmong(fields: readonly string[]): string[] {
    return fields.filter((f) => (INHERITABLE as readonly string[]).includes(f));
}

// Includes customFields: the form renders from this list, so a missing field is unsettable
function fieldsOf(kind: LocationKind): string[] {
    const schema = LOCATION_KIND_FIELD_SCHEMAS[kind];
    const props =
        (schema as {properties?: Record<string, unknown>}).properties ?? {};
    return Object.keys(props);
}

const GROUP_RANK: Readonly<Record<FieldGroup, number>> = Object.freeze(
    Object.fromEntries(FIELD_GROUP_ORDER.map((g, i) => [g, i])) as Record<
        FieldGroup,
        number
    >
);

function enrichFields(keys: readonly string[]): FieldDescriptor[] {
    return keys
        .map((k) => fieldMetaFor(k))
        .sort((a, b) => {
            const dg = GROUP_RANK[a.group] - GROUP_RANK[b.group];
            return dg !== 0 ? dg : a.label.localeCompare(b.label);
        });
}

export const LOCATION_KIND_DESCRIPTORS: readonly LocationKindDescriptor[] =
    Object.freeze([
        descriptor('continent', 'Continent', [], true, 0),
        descriptor('country', 'Country', ['continent'], true, 10),
        descriptor('region', 'Region / State', ['country'], false, 20),
        descriptor(
            'county',
            'County / District',
            ['region', 'country'],
            false,
            30
        ),
        descriptor('city', 'City', ['county', 'region', 'country'], false, 40),
        descriptor('neighborhood', 'Neighborhood', ['city'], false, 50),
        descriptor(
            'campus',
            'Campus',
            ['city', 'neighborhood', 'county', 'region', 'country'],
            true,
            60
        ),
        descriptor(
            'site',
            'Site',
            ['campus', 'city', 'neighborhood', 'county', 'region', 'country'],
            true,
            70
        ),
        descriptor(
            'building',
            'Building',
            // Physical containers may sit under any administrative level (Region, District, Branch)
            [
                'site',
                'campus',
                'city',
                'neighborhood',
                'county',
                'region',
                'country'
            ],
            true,
            80
        ),
        descriptor(
            'office',
            'Office / Suite',
            ['building', 'floor'],
            false,
            85
        ),
        descriptor('floor', 'Floor', ['building', 'office'], false, 90),
        descriptor('area', 'Area / Wing', ['site', 'floor'], false, 95),
        descriptor(
            'room',
            'Room',
            ['building', 'floor', 'area', 'office'],
            false,
            100
        ),
        descriptor('zone', 'Zone', ['room', 'area', 'floor'], false, 110)
    ] as const);

function descriptor(
    kind: LocationKind,
    label: string,
    allowedParents: readonly LocationKind[],
    allowRoot: boolean,
    sortRank: number
): LocationKindDescriptor {
    const fieldKeys = fieldsOf(kind);
    return Object.freeze({
        kind,
        label,
        allowedParents,
        allowRoot,
        fields: Object.freeze(
            enrichFields(fieldKeys)
        ) as readonly FieldDescriptor[],
        inheritableFields: Object.freeze(
            inheritablesAmong(fieldKeys)
        ) as readonly string[],
        sortRank
    });
}

const DESCRIPTOR_BY_KIND: Readonly<
    Record<LocationKind, LocationKindDescriptor>
> = Object.freeze(
    Object.fromEntries(
        LOCATION_KIND_DESCRIPTORS.map((d) => [d.kind, d])
    ) as Record<LocationKind, LocationKindDescriptor>
);

function descriptorFor(kind: LocationKind): LocationKindDescriptor {
    return DESCRIPTOR_BY_KIND[kind];
}

/** Root (null parent) is permitted only if the child declares allowRoot */
export function isValidParentage(
    childKind: LocationKind,
    parentKind: LocationKind | null
): boolean {
    const d = descriptorFor(childKind);
    if (parentKind === null) return d.allowRoot;
    return d.allowedParents.includes(parentKind);
}

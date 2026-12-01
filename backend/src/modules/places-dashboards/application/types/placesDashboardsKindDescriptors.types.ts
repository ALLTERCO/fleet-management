import type {LocationKind} from '@contracts/location';
import type {FieldDescriptor} from './placesDashboardsFieldMeta.types';
import type {OptionSetDescriptor} from './placesDashboardsOptionSets.types';

export interface LocationKindDescriptor {
    kind: LocationKind;
    label: string;
    /** Kinds that may be this kind's parent. Empty = root only. */
    allowedParents: readonly LocationKind[];
    /** True if this kind may sit at the root of the tree (no parent). */
    allowRoot: boolean;
    /** Rich per-field metadata — label/description/widget/group/optionSet/unit. */
    fields: readonly FieldDescriptor[];
    /** Which of the above fields inherit from the parent chain when unset. */
    inheritableFields: readonly string[];
    /** Relative nesting rank — higher = deeper. Used for sort + validation. */
    sortRank: number;
}

/** Payload for Location.ListKinds: descriptors plus option-set snapshots in one round-trip */
export interface LocationKindsDescribeResponse {
    kinds: readonly LocationKindDescriptor[];
    optionSets: Record<string, OptionSetDescriptor>;
}

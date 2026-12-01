// The slot behind energy's report-completeness port; app wiring fills it before boot.

import {notWired} from '../../utils/energyReportCompletenessSlot.util';

import type {EnergyIncompleteRange} from '@contracts/energy';
import type {EnergyReportCompleteness} from '../../../public/ports/energy.reportCompleteness.port';
import type {
    BoundedIncompleteRanges,
    OpenRangeRead,
    OpenRangeReader
} from '../../../public/types/energy.reportCompleteness.types';
import type {
    EmIncompleteRange,
    EmIncompleteRangePage
} from '../../types/energyRepository.types';

// One slot, filled by app wiring before boot.
const slot: {completeness?: EnergyReportCompleteness} = {};

export function setEnergyReportCompleteness(
    completeness: EnergyReportCompleteness | undefined
): void {
    slot.completeness = completeness;
}

function wired(): EnergyReportCompleteness {
    if (!slot.completeness) throw notWired();
    return slot.completeness;
}

/** Reports' range cap; throws while unset. */
export function boundIncompleteRanges(
    ranges: readonly EnergyIncompleteRange[],
    count?: number
): BoundedIncompleteRanges {
    return wired().boundIncompleteRanges(ranges, count);
}

/** Reports' empty range result; throws while unset. */
export function noIncompleteRanges(): BoundedIncompleteRanges {
    return wired().noIncompleteRanges();
}

/** Reports' public range mapping; throws while unset. */
export function publicIncompleteRanges(
    ranges: readonly EmIncompleteRange[],
    idMap: Readonly<Record<number, string>>,
    includePoint?: (device: string, channel: number) => boolean
): EnergyIncompleteRange[] {
    return wired().publicIncompleteRanges(ranges, idMap, includePoint);
}

/** Reports' capped range read; rejects while unset. */
export function readOpenRangePage(
    repo: OpenRangeReader,
    read: OpenRangeRead
): Promise<EmIncompleteRangePage> {
    return slot.completeness
        ? slot.completeness.readOpenRangePage(repo, read)
        : Promise.reject(notWired());
}

/** Reports' full range read; rejects while unset. */
export function readOpenRangesToFilter(
    repo: OpenRangeReader,
    read: OpenRangeRead
): Promise<EmIncompleteRange[]> {
    return slot.completeness
        ? slot.completeness.readOpenRangesToFilter(repo, read)
        : Promise.reject(notWired());
}

/** Reports' range tag filter; throws while unset. */
export function rangeMatchesTags(
    range: Pick<EmIncompleteRange, 'kind' | 'tag'>,
    tags: readonly string[]
): boolean {
    return wired().rangeMatchesTags(range, tags);
}

/** Reports' EM tag test; throws while unset. */
export function readsEmTag(tags: readonly string[]): boolean {
    return wired().readsEmTag(tags);
}

/** Reports' keeps-all tag rule; throws while unset. */
export function tagRuleKeepsAll(tags: readonly string[]): boolean {
    return wired().tagRuleKeepsAll(tags);
}

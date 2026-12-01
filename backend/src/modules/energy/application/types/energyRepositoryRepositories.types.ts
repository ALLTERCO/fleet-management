import type {EmIncompleteRange} from './energyRepository.types';

export interface EmIncompleteRangeRow {
    device: number;
    channel: number;
    kind: EmIncompleteRange['kind'];
    tag: string;
    range_from: Date | string;
    range_to: Date | string;
    expected_wh: number | null;
    stored_wh: number | null;
    total_count?: number | string | null;
}

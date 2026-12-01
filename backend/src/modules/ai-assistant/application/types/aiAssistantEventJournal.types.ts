import {DeviceConnectionFacade} from '@modules/device-connection/public/facade/deviceConnection.facade';

import type {CounterName} from '@platform/observability/services/counters';
import type {
    DeviceJournalObservation,
    ResourceJournalObservation
} from '../../public/types/aiAssistant.types';

export type QueuedJournalRow =
    | {kind: 'device'; row: DeviceJournalObservation}
    | {kind: 'resource'; row: ResourceJournalObservation};

export type QueuedRowKind = QueuedJournalRow['kind'];

type FenceParams = ReturnType<DeviceConnectionFacade['fenceParams']>;

export type RowOf<K extends QueuedRowKind> = Extract<
    QueuedJournalRow,
    {kind: K}
>['row'];

export interface BatchWriter<K extends QueuedRowKind> {
    method: string;
    params(organizationId: string, rows: RowOf<K>[]): Record<string, unknown>;
    droppedCounter: CounterName;
    label: string;
    writesRowByRowWhenRefused: boolean;
    // Same rows behind the connection fence, used unless the fence is off.
    fenced?: {
        method: string;
        params(
            organizationId: string,
            rows: RowOf<K>[],
            fence: FenceParams
        ): Record<string, unknown>;
    };
}

export type KindGroup =
    | {kind: 'device'; rows: DeviceJournalObservation[]}
    | {kind: 'resource'; rows: ResourceJournalObservation[]};

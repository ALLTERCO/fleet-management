// Compatibility facade. StatusStream is the single implementation.
import {Injectable} from '@nestjs/common';

import {StatusStream} from './StatusStream';

/** What StatusOverflowStream offers its takers. */
export interface StatusOverflowStreamContract
    extends Pick<
        StatusOverflowStream,
        | 'spillStatusEntry'
        | 'getOverflowStream'
        | 'getOverflowDrainerStream'
        | 'resetForTests'
        | 'resetSaturationStateForTests'
    > {}

@Injectable()
export class StatusOverflowStream implements StatusOverflowStreamContract {
    public constructor(private readonly statusStream: StatusStream) {}

    public async spillStatusEntry(
        fields: Record<string, string>
    ): Promise<void> {
        await this.statusStream.appendStatusFieldsBestEffort(fields);
    }

    public getOverflowStream() {
        return this.statusStream.getStatusStream();
    }

    public getOverflowDrainerStream() {
        return this.statusStream.getStatusDrainerStream();
    }

    public resetForTests(): void {
        this.statusStream.resetForTests();
    }

    public resetSaturationStateForTests(): void {
        this.statusStream.resetSaturationStateForTests();
    }
}

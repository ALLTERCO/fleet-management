import {Injectable} from '@nestjs/common';

type BootStart = () => Promise<void> | void;

/** Work that starts once boot has finished, after AlertEngine.start(), before web traffic. */
@Injectable()
export class BootPhase {
    private readonly starts: BootStart[] = [];
    private completed = false;

    public onBootComplete(start: BootStart): void {
        if (this.completed) {
            throw new Error('BootPhase already completed');
        }
        this.starts.push(start);
    }

    // One at a time, in registration order; a failing start fails boot.
    public async complete(): Promise<void> {
        if (this.completed) {
            throw new Error('BootPhase already completed');
        }
        this.completed = true;
        for (const start of this.starts) {
            await start();
        }
    }
}

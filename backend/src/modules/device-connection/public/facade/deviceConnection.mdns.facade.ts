// mDNS scanner for other modules; every method forwards to the scanner, no state

import {Injectable} from '@nestjs/common';

import {Mdns} from '../../application/services/Mdns';

/** The mDNS scanner switch the mDNS component uses. */
@Injectable()
export class DeviceConnectionMdnsFacade {
    public constructor(private readonly mdns: Mdns) {}

    /** True while the scanner runs. */
    public started(): boolean {
        return this.mdns.started();
    }

    public start(): void {
        this.mdns.start();
    }

    public stop(): void {
        this.mdns.stop();
    }
}

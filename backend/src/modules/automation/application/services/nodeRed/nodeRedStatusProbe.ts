// Short timeout and a reused answer, so a polling page cannot turn into load on Node-RED.

import {Injectable} from '@nestjs/common';
import {tuning} from '@platform/config/tuning';
import {getLogger} from '@platform/shared/services/logging/logger';

import {countTabs} from '../../utils/automationNodeRedStatusProbe.util';
import {nodeRedAvailable} from './available';
import {nodeRedAdminHeaders, nodeRedAdminUrl} from './nodeRedFlowClient';
import {nodeRedLockedOrg} from './orgLock';

interface NodeRedStatus {
    enabled: boolean;
    reachable: boolean;
    orgId?: string;
    flowCount?: number;
    checkedAt: string;
}

type Probe = () => Promise<number>;

/** What the component and the editor proxy need: the cached Node-RED health. */
interface NodeRedStatusReader {
    readNodeRedStatus(): Promise<NodeRedStatus>;
}

/** Node-RED health with a short cache and one probe in flight at a time. */
@Injectable()
export class NodeRedStatusProbe implements NodeRedStatusReader {
    private readonly logger = getLogger('node-red-status');
    private cached: {value: NodeRedStatus; expiresAt: number} | null = null;
    private inflight: Promise<NodeRedStatus> | null = null;
    private probe: Probe = NodeRedStatusProbe.probeFlowCount;

    /** Current Node-RED health, at most `statusCacheMs` old. Never throws. */
    public readNodeRedStatus(): Promise<NodeRedStatus> {
        if (this.cached && this.cached.expiresAt > Date.now()) {
            return Promise.resolve(this.cached.value);
        }
        this.inflight ??= this.refresh().finally(() => {
            this.inflight = null;
        });
        return this.inflight;
    }

    /** Test seam: swap the probe and forget the cached answer. */
    public _setStatusProbeForTest(next: Probe | null): void {
        this.probe = next ?? NodeRedStatusProbe.probeFlowCount;
        this.cached = null;
        this.inflight = null;
    }

    private unreachable(error: unknown): NodeRedStatus {
        this.logger.warn('Node-RED health probe failed', {err: error});
        return {...NodeRedStatusProbe.baseStatus(), reachable: false};
    }

    private checkNow(): Promise<NodeRedStatus> {
        if (!nodeRedAvailable()) {
            return Promise.resolve({
                ...NodeRedStatusProbe.baseStatus(),
                reachable: false
            });
        }
        return this.probe().then(
            (flowCount) => ({
                ...NodeRedStatusProbe.baseStatus(),
                reachable: true,
                flowCount
            }),
            (error: unknown) => this.unreachable(error)
        );
    }

    private async refresh(): Promise<NodeRedStatus> {
        const value = await this.checkNow();
        this.cached = {
            value,
            expiresAt: Date.now() + tuning.nodeRed.statusCacheMs
        };
        return value;
    }

    /** Reads the flow count with the short status timeout. Throws when down. */
    private static async probeFlowCount(): Promise<number> {
        const res = await fetch(nodeRedAdminUrl('/flows'), {
            headers: {
                ...nodeRedAdminHeaders(),
                'Node-RED-API-Version': 'v2',
                accept: 'application/json'
            },
            signal: AbortSignal.timeout(tuning.nodeRed.statusTimeoutMs)
        });
        if (!res.ok) throw new Error(`Node-RED returned ${res.status}`);
        return countTabs(await res.json());
    }

    private static baseStatus(): Omit<NodeRedStatus, 'reachable'> {
        const orgId = nodeRedLockedOrg();
        return {
            enabled: nodeRedAvailable(),
            checkedAt: new Date().toISOString(),
            ...(orgId ? {orgId} : {})
        };
    }
}

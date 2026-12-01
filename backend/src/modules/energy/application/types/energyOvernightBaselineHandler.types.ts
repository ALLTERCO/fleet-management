import type {Caller} from '@platform/rpc/Caller';
import type {BaselineFetcher} from './energyBaselineHandler.types';
import type {DeviceAccessSender} from './energyDeviceAccessFilter.types';

export type OvernightBaselineSender = Caller & DeviceAccessSender;

export interface OvernightBaselineDeps {
    /** The same per-(device, tag) baseline read Energy.Baseline uses. */
    fetchBaseline: BaselineFetcher;
    /** The organization's resolved IANA zone. Never the server clock. */
    organizationTimeZone: (organizationId: string) => Promise<string>;
    /** Injected so the "most recent completed night" is deterministic. */
    now?: () => Date;
}

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {
    assertOrderedRange,
    parseDateParam,
    tenantReadScope
} from '../../../../../platform/rpc/component/readQuerySupport';
import {buildListResponse} from '../../../../../platform/rpc/utils/listResponse';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    DEVICE_EVENT_DESCRIBE,
    DEVICE_EVENT_QUERY_PARAMS_SCHEMA
} from '../../../../../types/api/deviceevents';
import {canViewAuditLog} from '../../../../identity-access/application/services/component/authzPermissions';
import {queryDeviceEvents} from '../deviceEvents/queryDeviceEvents';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

interface DeviceEventConfig {
    enabled: boolean;
}

interface DeviceEventQueryParams {
    from?: string;
    to?: string;
    shellyIds?: string[];
    component?: string;
    kind?: string;
    limit?: number;
    offset?: number;
}

// Read access to the device change journal. Append-only; no write methods —
// rows are produced by DeviceEventLogger on the device message path.
@Injectable()
export default class DeviceEventComponent extends Component<DeviceEventConfig> {
    constructor() {
        super('deviceevents');
    }

    protected override getDefaultConfig(): DeviceEventConfig {
        return {enabled: true};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return DEVICE_EVENT_DESCRIBE;
    }

    @Component.NoAudit
    @Component.Expose('Query')
    @Component.CheckPermissions(canViewAuditLog)
    async query(rawParams: unknown, sender: Caller) {
        const params = validateOrThrow<DeviceEventQueryParams>(
            rawParams,
            DEVICE_EVENT_QUERY_PARAMS_SCHEMA
        );
        const limit = params.limit ?? 200;
        const offset = params.offset ?? 0;
        const from = parseDateParam(params.from, 'from');
        const to = parseDateParam(params.to, 'to');
        assertOrderedRange(from, to);

        const rows = await queryDeviceEvents({
            organizationId: tenantReadScope(sender),
            from,
            to,
            shellyIds: params.shellyIds,
            component: params.component,
            kind: params.kind,
            limit,
            offset
        });
        // Estimated total — rows.length === limit means there may be more.
        const hasMore = rows.length >= limit;
        return buildListResponse(
            rows,
            hasMore ? offset + rows.length + 1 : offset + rows.length,
            limit,
            offset
        );
    }
}

// Discovery RPCs — AdmitDevice + ScanLan.

import {
    DISCOVERY_DESCRIBE,
    DISCOVERY_SCAN_LAN_PARAMS_SCHEMA,
    type DiscoveryAdmitDeviceParams,
    type DiscoveryAdmitDeviceResult,
    type DiscoveryProbeParams,
    type DiscoveryProbeResult,
    type DiscoveryScanLanParams
} from '@contracts/discovery';
import {
    DiscoveryAdmitDeviceParamsSchemaDto,
    DiscoveryProbeParamsSchemaDto
} from '@contracts/discovery.params.dto';
import {DOMAIN_ERRORS} from '@contracts/errors';
import {Injectable} from '@nestjs/common';
import Component from '@platform/rpc/component/Component';
import {requireOrganizationId} from '@platform/rpc/scope';
import {
    classifyByCode,
    rpcErrorCode,
    rpcErrorDetail,
    withOutcomeCounter
} from '@platform/rpc/services/rpcOutcomeCounter';
import RpcError from '@platform/rpc/types/RpcError';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';

import {DISCOVERY_RPC} from '../../../api/dto/deviceConnectionRpc.dto';
import {DEVICE_CONNECTION_CRUD_COMPONENT} from '../../../api/permissions/deviceConnectionRpc.permission';
import {ADMIT_REBOOT_OPERATION} from '../../utils/deviceConnectionAdmitDevice.util';
import {AdmitDevice} from '../discovery/admitDevice';
import {ProbeHost} from '../discovery/probeHost';
import {ScanLan} from '../discovery/scanLan';

import type {DescribeOutput} from '@contracts/_describe';
import type {Caller} from '@platform/rpc/Caller';

const ADMIT_METRIC = 'discovery_admit_device_total';
const PROBE_METRIC = 'discovery_probe_total';
const SCAN_METRIC = 'discovery_scan_lan_total';

// Reboot-time failures give 'reboot_failed', probe-time 'unreachable'; keyed by code
const UNAUTHORIZED_CODE = -32000;

// Subset of admit's table — no auth/reboot codes since probe never mutates.
const PROBE_OUTCOME_BY_CODE: Record<number, string> = {
    [DOMAIN_ERRORS.OrgScopeRequired.code]: 'unauthorized',
    [DOMAIN_ERRORS.UnsupportedDeviceGen.code]: 'unsupported_gen',
    [DOMAIN_ERRORS.NotAShellyDevice.code]: 'unsupported_gen',
    [DOMAIN_ERRORS.FirmwareTooOld.code]: 'firmware_too_old',
    [DOMAIN_ERRORS.HostNotAllowed.code]: 'host_not_allowed',
    [DOMAIN_ERRORS.ServiceUnavailable.code]: 'unreachable'
};

const ADMIT_OUTCOME_BY_CODE: Record<number, string> = {
    [UNAUTHORIZED_CODE]: 'unauthorized',
    [DOMAIN_ERRORS.OrgScopeRequired.code]: 'unauthorized',
    [DOMAIN_ERRORS.AuthRequired.code]: 'auth_required',
    [DOMAIN_ERRORS.AuthFailed.code]: 'auth_required',
    [DOMAIN_ERRORS.UnsupportedDeviceGen.code]: 'unsupported_gen',
    [DOMAIN_ERRORS.NotAShellyDevice.code]: 'unsupported_gen',
    [DOMAIN_ERRORS.FirmwareTooOld.code]: 'firmware_too_old',
    [DOMAIN_ERRORS.HostNotAllowed.code]: 'host_not_allowed'
};

const SCAN_OUTCOME_BY_CODE: Record<number, string> = {
    [DOMAIN_ERRORS.ServiceUnavailable.code]: 'mdns_unavailable'
};

interface Config {
    viewer_visible: boolean;
}

@Injectable()
export class DiscoveryComponent extends Component<Config> {
    private static readonly classifyProbe = classifyByCode(
        PROBE_OUTCOME_BY_CODE
    );

    private static readonly classifyAdmitByCode = classifyByCode(
        ADMIT_OUTCOME_BY_CODE
    );

    private static readonly classifyScan = classifyByCode(SCAN_OUTCOME_BY_CODE);

    constructor(
        private readonly admit: AdmitDevice,
        private readonly probeHost: ProbeHost,
        private readonly scan: ScanLan
    ) {
        super('discovery', {viewer_visible: false});
    }

    protected override getDefaultConfig(): Config {
        return {viewer_visible: false};
    }

    @Component.NoAudit
    @Component.Expose(DISCOVERY_RPC.method.Describe)
    @Component.NoPermissions
    describe(): DescribeOutput {
        return DISCOVERY_DESCRIBE;
    }

    @Component.Expose(DISCOVERY_RPC.method.AdmitDevice, {
        params: DiscoveryAdmitDeviceParamsSchemaDto
    })
    @Component.AcceptsScopedToken('devices.create')
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'create'
    )
    async admitDevice(
        p: DiscoveryAdmitDeviceParamsSchemaDto,
        sender: Caller
    ): Promise<DiscoveryAdmitDeviceResult> {
        return withOutcomeCounter({
            metric: ADMIT_METRIC,
            classify: DiscoveryComponent.classifyAdmit,
            run: () => this.#admitAuthorized(p, sender)
        });
    }

    async #admitAuthorized(
        p: DiscoveryAdmitDeviceParams,
        sender: Caller
    ): Promise<DiscoveryAdmitDeviceResult> {
        const organizationId = requireOrganizationId(sender, p);
        const actorId = sender.getUser()?.username;
        if (!actorId) throw RpcError.Unauthorized();
        return this.admit.admitDevice({
            host: p.host,
            password: p.password,
            groupId: p.groupId,
            organizationId,
            actorId
        });
    }

    @Component.Expose(DISCOVERY_RPC.method.Probe, {
        params: DiscoveryProbeParamsSchemaDto
    })
    @Component.AcceptsScopedToken('devices.read')
    @Component.CrudPermission(DEVICE_CONNECTION_CRUD_COMPONENT.devices, 'read')
    async probe(
        p: DiscoveryProbeParamsSchemaDto,
        sender: Caller
    ): Promise<DiscoveryProbeResult> {
        return withOutcomeCounter({
            metric: PROBE_METRIC,
            classify: DiscoveryComponent.classifyProbe,
            run: () => this.#probeAuthorized(p, sender)
        });
    }

    async #probeAuthorized(
        p: DiscoveryProbeParams,
        sender: Caller
    ): Promise<DiscoveryProbeResult> {
        const organizationId = requireOrganizationId(sender, p);
        return this.probeHost.probeHost({host: p.host, organizationId});
    }

    @Component.Expose(DISCOVERY_RPC.method.ScanLan)
    @Component.CrudPermission(
        DEVICE_CONNECTION_CRUD_COMPONENT.devices,
        'create'
    )
    async scanLan(params: unknown, sender: Caller): Promise<unknown> {
        const p = validateOrThrow<DiscoveryScanLanParams>(
            params ?? {},
            DISCOVERY_SCAN_LAN_PARAMS_SCHEMA
        );
        return withOutcomeCounter({
            metric: SCAN_METRIC,
            classify: DiscoveryComponent.classifyScan,
            run: () => this.#scanAuthorized(p, sender)
        });
    }

    async #scanAuthorized(
        p: DiscoveryScanLanParams,
        sender: Caller
    ): Promise<unknown> {
        const orgId = requireOrganizationId(sender, p);
        return this.scan.scanLan({orgId, timeoutMs: p.timeoutMs});
    }

    private static classifyAdmit(err: unknown): string {
        if (rpcErrorCode(err) === DOMAIN_ERRORS.ServiceUnavailable.code) {
            return rpcErrorDetail(err, 'operation') === ADMIT_REBOOT_OPERATION
                ? 'reboot_failed'
                : 'unreachable';
        }
        return DiscoveryComponent.classifyAdmitByCode(err);
    }
}

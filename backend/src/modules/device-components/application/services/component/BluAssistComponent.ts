// bluassist.* — wraps GATTC.* on a Shelly BLU Assistant for scan, connect,
// discover, read/write, notify, bonding, and call. Connection tracker keeps
// a hint-cache of active slots for the UI.

import {Injectable} from '@nestjs/common';

import Component from '../../../../../platform/rpc/component/Component';
import {requireOrganizationId} from '../../../../../platform/rpc/scope';
import {
    BLUASSIST_DESCRIBE,
    type BluAssistConnectionListResponse,
    type BluAssistScanKnown,
    type BluAssistScanResponse,
    type BluAssistScanResult
} from '../../../../../types/api/bluassist';
import {
    BluAssistAddrParamsSchemaDto,
    BluAssistBondEnParamsSchemaDto,
    BluAssistCallParamsSchemaDto,
    BluAssistConnectionListParamsSchemaDto,
    BluAssistConnectParamsSchemaDto,
    BluAssistDisconnectParamsSchemaDto,
    BluAssistDiscoverParamsSchemaDto,
    BluAssistReadParamsSchemaDto,
    BluAssistScanParamsSchemaDto,
    BluAssistSetNotifyParamsSchemaDto,
    BluAssistWriteParamsSchemaDto
} from '../../../../../types/api/bluassist.params.dto';
import {DevicesBluetoothFacade} from '../../../../devices/public/facade/devices.bluetooth.facade';
import {DevicesDeviceRpcFacade} from '../../../../devices/public/facade/devices.deviceRpc.facade';
import {parseAdvData} from '../../utils/deviceComponentsBluAssistAdvParser.util';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';

const DEFAULT_SCAN = {
    active: false,
    duration_ms: 5000,
    window_ms: 95,
    interval_ms: 100,
    rssi_thr: -100
};

interface RawScanRow {
    addr?: unknown;
    rssi?: unknown;
    adv_data?: unknown;
}

function baseMac(addr: string): string {
    return addr.split(',')[0].toLowerCase();
}

function enrichParsedWithCatalog(
    bluetooth: DevicesBluetoothFacade,
    raw: ReturnType<typeof parseAdvData>
): BluAssistScanResult['parsed'] {
    if (raw.modelId == null) return {...raw};
    const profile = bluetooth.resolveBluDeviceInfo(undefined, raw.modelId);
    return {
        ...raw,
        modelString: profile.modelId,
        productName: profile.modelId ? profile.productName : undefined
    };
}

@Injectable()
export default class BluAssistComponent extends Component<any> {
    constructor(
        private readonly deviceRpc: DevicesDeviceRpcFacade,
        private readonly bluetooth: DevicesBluetoothFacade
    ) {
        super('bluassist', {
            set_config_methods: false,
            auto_apply_config: false
        });
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return BLUASSIST_DESCRIBE;
    }

    @Component.Expose('Scan', {params: BluAssistScanParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcScan(
        v: BluAssistScanParamsSchemaDto,
        sender: Caller
    ): Promise<BluAssistScanResponse> {
        requireOrganizationId(sender);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const scanParams = {
            active: v.active ?? DEFAULT_SCAN.active,
            duration_ms: v.duration_ms ?? DEFAULT_SCAN.duration_ms,
            window_ms: v.window_ms ?? DEFAULT_SCAN.window_ms,
            interval_ms: v.interval_ms ?? DEFAULT_SCAN.interval_ms,
            rssi_thr: v.rssi_thr ?? DEFAULT_SCAN.rssi_thr
        };
        const scanResp = await this.deviceRpc.wrapDeviceRpc('GATTC.Scan', () =>
            device.sendRPC('GATTC.Scan', scanParams)
        );
        const rawResults: RawScanRow[] = Array.isArray(
            (scanResp as {results?: unknown})?.results
        )
            ? (scanResp as {results: RawScanRow[]}).results
            : [];

        const knownByMac = await buildFleetByAddr(this.bluetooth, sender);
        const shellyOnly = v.shellyOnly ?? true;
        const enriched: BluAssistScanResult[] = [];
        for (const r of rawResults) {
            const addr = typeof r.addr === 'string' ? r.addr : null;
            const rssi = typeof r.rssi === 'number' ? r.rssi : null;
            if (!addr || rssi === null) continue;
            const advData =
                typeof r.adv_data === 'string' ? r.adv_data : undefined;
            const parsedRaw = advData ? parseAdvData(advData) : undefined;
            const parsed = parsedRaw
                ? enrichParsedWithCatalog(this.bluetooth, parsedRaw)
                : undefined;
            const known = knownByMac.get(baseMac(addr));
            if (shellyOnly && !parsed?.isShellyBlu && !known) continue;
            enriched.push({addr, rssi, advData, parsed, knownInFleet: known});
        }
        enriched.sort((a, b) => b.rssi - a.rssi);
        return {results: enriched, scanned: rawResults.length};
    }

    @Component.Expose('Connect', {params: BluAssistConnectParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcConnect(v: BluAssistConnectParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        // Pool cap is enforced by firmware; the local tracker can desync if a
        // peer disconnects without notice, so don't pre-reject here.
        const args: Record<string, unknown> = {addr: v.addr};
        if (v.timeout_ms !== undefined) args.timeout = v.timeout_ms;
        const resp = (await this.deviceRpc.wrapDeviceRpc('GATTC.Connect', () =>
            device.sendRPC('GATTC.Connect', args)
        )) as {conn_id?: number; mtu?: number} | undefined;
        if (resp?.conn_id === undefined) {
            throw new Error('GATTC.Connect did not return conn_id');
        }
        this.bluetooth.recordBluAssistConnect(v.shellyID, {
            conn_id: resp.conn_id,
            addr: v.addr,
            mtu: resp.mtu
        });
        return {conn_id: resp.conn_id, addr: v.addr, mtu: resp.mtu};
    }

    @Component.Expose('Disconnect', {
        params: BluAssistDisconnectParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcDisconnect(v: BluAssistDisconnectParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        if (v.conn_id === undefined && v.addr === undefined) {
            throw new Error('conn_id or addr is required');
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const args: Record<string, unknown> = {};
        if (v.conn_id !== undefined) args.conn_id = v.conn_id;
        if (v.addr !== undefined) args.addr = v.addr;
        const resp = await this.deviceRpc.wrapDeviceRpc(
            'GATTC.Disconnect',
            () => device.sendRPC('GATTC.Disconnect', args)
        );
        this.bluetooth.recordBluAssistDisconnect(v.shellyID, {
            conn_id: v.conn_id,
            addr: v.addr
        });
        return resp ?? {};
    }

    @Component.Expose('Discover', {params: BluAssistDiscoverParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcDiscover(v: BluAssistDiscoverParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        if (v.conn_id === undefined && v.addr === undefined) {
            throw new Error('conn_id or addr is required');
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const args: Record<string, unknown> = {};
        if (v.conn_id !== undefined) args.conn_id = v.conn_id;
        if (v.addr !== undefined) args.addr = v.addr;
        const resp = await this.deviceRpc.wrapDeviceRpc('GATTC.Discover', () =>
            device.sendRPC('GATTC.Discover', args)
        );
        if (v.conn_id !== undefined)
            this.bluetooth.markBluAssistDiscovered(v.shellyID, v.conn_id);
        return resp ?? {};
    }

    @Component.Expose('Read', {params: BluAssistReadParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcRead(v: BluAssistReadParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        if (v.handle === undefined && (!v.svc || !v.chr)) {
            throw new Error('handle or svc+chr are required');
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const args: Record<string, unknown> = {conn_id: v.conn_id};
        if (v.handle !== undefined) args.handle = v.handle;
        if (v.svc) args.svc = v.svc;
        if (v.chr) args.chr = v.chr;
        return (
            (await this.deviceRpc.wrapDeviceRpc('GATTC.Read', () =>
                device.sendRPC('GATTC.Read', args)
            )) ?? {}
        );
    }

    @Component.Expose('Write', {params: BluAssistWriteParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcWrite(v: BluAssistWriteParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        if (v.handle === undefined && (!v.svc || !v.chr)) {
            throw new Error('handle or svc+chr are required');
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const args: Record<string, unknown> = {
            conn_id: v.conn_id,
            data: v.data
        };
        if (v.handle !== undefined) args.handle = v.handle;
        if (v.svc) args.svc = v.svc;
        if (v.chr) args.chr = v.chr;
        if (v.response !== undefined) args.response = v.response;
        return (
            (await this.deviceRpc.wrapDeviceRpc('GATTC.Write', () =>
                device.sendRPC('GATTC.Write', args)
            )) ?? {}
        );
    }

    @Component.Expose('SetNotify', {params: BluAssistSetNotifyParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcSetNotify(v: BluAssistSetNotifyParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        if (v.handle === undefined && (!v.svc || !v.chr)) {
            throw new Error('handle or svc+chr are required');
        }
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const args: Record<string, unknown> = {
            conn_id: v.conn_id,
            mode: v.mode
        };
        if (v.handle !== undefined) args.handle = v.handle;
        if (v.svc) args.svc = v.svc;
        if (v.chr) args.chr = v.chr;
        return (
            (await this.deviceRpc.wrapDeviceRpc('GATTC.SetNotify', () =>
                device.sendRPC('GATTC.SetNotify', args)
            )) ?? {}
        );
    }

    @Component.Expose('Call', {params: BluAssistCallParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcCall(params: BluAssistCallParamsSchemaDto, sender: Caller) {
        const v = params;
        requireOrganizationId(sender);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        const args: Record<string, unknown> = {
            addr: v.addr,
            method: v.method
        };
        if (v.params) args.params = v.params;
        return (
            (await this.deviceRpc.wrapDeviceRpc('GATTC.Call', () =>
                device.sendRPC('GATTC.Call', args)
            )) ?? {}
        );
    }

    @Component.Expose('Bond.Enable', {params: BluAssistBondEnParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcBondEnable(v: BluAssistBondEnParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return (
            (await this.deviceRpc.wrapDeviceRpc('GATTC.BondEn', () =>
                device.sendRPC('GATTC.BondEn', {enable: v.enable})
            )) ?? {}
        );
    }

    @Component.Expose('Bond.Has', {params: BluAssistAddrParamsSchemaDto})
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcBondHas(v: BluAssistAddrParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        try {
            return (
                (await this.deviceRpc.wrapDeviceRpc('GATTC.HaveBond', () =>
                    device.sendRPC('GATTC.HaveBond', {addr: v.addr})
                )) ?? {}
            );
        } catch (err) {
            // Firmware returns 404 "bond not found" when none exists. Normalize.
            const msg = err instanceof Error ? err.message : String(err);
            if (/bond not found/i.test(msg)) return {have_bond: false};
            throw err;
        }
    }

    @Component.Expose('Bond.Delete', {params: BluAssistAddrParamsSchemaDto})
    @Component.CrudPermission('devices', 'update', (p) => p?.shellyID)
    async rpcBondDelete(v: BluAssistAddrParamsSchemaDto, sender: Caller) {
        requireOrganizationId(sender);
        const device = this.deviceRpc.getDeviceOrThrow(v.shellyID);
        return (
            (await this.deviceRpc.wrapDeviceRpc('GATTC.DeleteBond', () =>
                device.sendRPC('GATTC.DeleteBond', {addr: v.addr})
            )) ?? {}
        );
    }

    @Component.NoAudit
    @Component.Expose('Connection.List', {
        params: BluAssistConnectionListParamsSchemaDto
    })
    @Component.CrudPermission('devices', 'read', (p) => p?.shellyID)
    async rpcConnectionList(
        v: BluAssistConnectionListParamsSchemaDto,
        sender: Caller
    ): Promise<BluAssistConnectionListResponse> {
        requireOrganizationId(sender);
        this.deviceRpc.getDeviceOrThrow(v.shellyID); // permission/existence gate only
        const slots = this.bluetooth
            .listBluAssistConnections(v.shellyID)
            .map((c) => ({
                conn_id: c.conn_id,
                addr: c.addr,
                openedAt: new Date(c.openedAt).toISOString(),
                discoveredAt: c.discoveredAt
                    ? new Date(c.discoveredAt).toISOString()
                    : undefined,
                mtu: c.mtu
            }));
        return {
            slots,
            capacity: this.bluetooth.maxBluAssistConnections,
            inUse: slots.length
        };
    }

    protected override getDefaultConfig() {
        return {};
    }
}

// Map of base-MAC → fleet record. Builds from in-memory device state.
async function buildFleetByAddr(
    bluetooth: DevicesBluetoothFacade,
    sender: Caller
): Promise<Map<string, BluAssistScanKnown>> {
    const map = new Map<string, BluAssistScanKnown>();
    const devices = bluetooth.listDevices();
    const allowed = await sender.filterAccessibleDevices(
        devices.map((d) => d.shellyID)
    );
    for (const device of devices) {
        if (!allowed.has(device.shellyID)) continue;
        const status = device.status as Record<string, unknown> | undefined;
        const config = device.config as Record<string, unknown> | undefined;
        if (!status) continue;
        for (const [key, value] of Object.entries(status)) {
            if (!key.startsWith('bthomedevice:')) continue;
            const addr = (value as {addr?: unknown})?.addr;
            if (typeof addr !== 'string') continue;
            const cfg = config?.[key] as {name?: unknown} | undefined;
            const name =
                typeof cfg?.name === 'string' && cfg.name ? cfg.name : key;
            map.set(addr.toLowerCase(), {
                externalId: `${device.shellyID}.${key}`,
                name,
                gatewayShellyId: device.shellyID
            });
        }
    }
    return map;
}

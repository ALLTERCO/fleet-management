// List views render only these fields, so full status and settings stay off the list payload.

export function buildSlimStatus(
    status: Record<string, any>,
    details?: Set<string>
): Record<string, unknown> {
    const slimStatus: Record<string, unknown> = {};

    // Battery/online detection fields
    if (status.ts != null) slimStatus.ts = status.ts;
    if (status.sys) {
        // "sys" detail = include full sys object
        if (details?.has('sys')) {
            slimStatus.sys = status.sys;
        } else {
            const sys: Record<string, unknown> = {};
            slimStatus.sys = sys;
            if (status.sys.unixtime != null) sys.unixtime = status.sys.unixtime;
            if (status.sys.wakeup_period != null)
                sys.wakeup_period = status.sys.wakeup_period;
            if (status.sys.available_updates != null)
                sys.available_updates = status.sys.available_updates;
        }
    }
    // Battery level (non-indexed key)
    if (status.devicepower) slimStatus.devicepower = status.devicepower;

    // Connectivity summary — the settings modal shows per-transport state
    // (nav dots, section badges) before the full device payload loads.
    const wifi = status.wifi;
    if (wifi) {
        const slimWifi: Record<string, unknown> = {};
        slimStatus.wifi = slimWifi;
        if (wifi.status != null) slimWifi.status = wifi.status;
        if (wifi.sta_ip != null) slimWifi.sta_ip = wifi.sta_ip;
        if (wifi.ssid != null) slimWifi.ssid = wifi.ssid;
        if (wifi.rssi != null) slimWifi.rssi = wifi.rssi;
    }
    if (status.eth?.ip != null) slimStatus.eth = {ip: status.eth.ip};
    for (const key of ['cloud', 'mqtt', 'ws'] as const) {
        if (status[key]?.connected != null) {
            slimStatus[key] = {connected: status[key].connected};
        }
    }

    // All component status (switch:0, light:0, cover:0, devicepower:0, etc.)
    // Keyed with "type:id" — needed by dashboard/entity widgets for controls
    for (const key in status) {
        if (key.includes(':')) slimStatus[key] = status[key];
    }

    // Optional detail sections — network, connectivity, protocols
    if (details) {
        for (const detail of details) {
            if (
                detail !== 'sys' &&
                detail !== 'status' &&
                detail !== 'settings' &&
                status[detail] != null
            ) {
                slimStatus[detail] = status[detail];
            }
        }
    }

    return slimStatus;
}

export function buildSlimSettings(
    config: Record<string, any>
): Record<string, unknown> {
    const slim: Record<string, unknown> = {};
    for (const key in config) {
        if (key.startsWith('bthomedevice:')) {
            const c = config[key];
            slim[key] = {
                addr: c?.addr,
                name: c?.name,
                productName: c?.meta?.productName,
                modelId: c?.meta?.modelId,
                modelNumericId: c?.meta?.modelNumericId,
                localName: c?.meta?.localName,
                isRemote: c?.meta?.isRemote,
                controls: c?.meta?.controls,
                meta: {
                    productName: c?.meta?.productName,
                    modelId: c?.meta?.modelId,
                    modelNumericId: c?.meta?.modelNumericId,
                    localName: c?.meta?.localName,
                    isRemote: c?.meta?.isRemote,
                    controls: c?.meta?.controls
                }
            };
        } else if (key.startsWith('blutrv:')) {
            const c = config[key];
            slim[key] = {
                id: c?.id,
                addr: c?.addr,
                name: c?.name,
                trv: c?.trv,
                temp_sensors: c?.temp_sensors,
                dw_sensors: c?.dw_sensors,
                override_delay: c?.override_delay
            };
        } else if (key.startsWith('bthomesensor:')) {
            const c = config[key];
            slim[key] = {
                id: c?.id,
                addr: c?.addr,
                obj_id: c?.obj_id,
                idx: c?.idx ?? c?.obj_idx,
                name: c?.name
            };
        } else if (key.startsWith('presencezone:')) {
            const c = config[key];
            slim[key] = {
                id: c?.id,
                name: c?.name,
                enable: c?.enable,
                color: c?.color,
                area: c?.area
            };
        } else if (key.startsWith('thermostat:')) {
            const c = config[key];
            slim[key] = {
                id: c?.id,
                type: c?.type,
                enable: c?.enable,
                target_C: c?.target_C,
                display_unit: c?.display_unit
            };
        } else if (key === 'presence' || key === 'presence:0') {
            const c = config[key];
            slim[key] = {
                enable: c?.enable,
                num_tracks: c?.num_tracks,
                zmin: c?.zmin,
                zmax: c?.zmax,
                main_zone: c?.main_zone,
                sensor: c?.sensor
                    ? {
                          position: c.sensor.position,
                          sensitivity: c.sensor.sensitivity,
                          power: c.sensor.power,
                          height: c.sensor.height,
                          tilt: c.sensor.tilt
                      }
                    : undefined
            };
        } else {
            // Only BTHome-style fan-out lists are slimmed.
            slim[key] = config[key];
        }
    }
    return slim;
}

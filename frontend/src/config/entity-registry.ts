import {type Component, defineAsyncComponent} from 'vue';

import {getBThomeIcon} from '@/config/bthome-presentation';

// Each card type's code loads only when a card of that type is shown.
const EntityTemplate_BluGw = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_BluGw.vue')
);
const EntityTemplate_BluTrv = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_BluTrv.vue')
);
const EntityTemplate_BM = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_BM.vue')
);
const EntityTemplate_Boolean = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Boolean.vue')
);
const EntityTemplate_BthomeSensor = defineAsyncComponent(
    () =>
        import('@/components/entity-templates/EntityTemplate_BthomeSensor.vue')
);
const EntityTemplate_Bulb = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Bulb.vue')
);
const EntityTemplate_Camera = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Camera.vue')
);
const EntityTemplate_CameraZone = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_CameraZone.vue')
);
const EntityTemplate_CB = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_CB.vue')
);
const EntityTemplate_Cover = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Cover.vue')
);
const EntityTemplate_Cury = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Cury.vue')
);
const EntityTemplate_DaliLight = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_DaliLight.vue')
);
const EntityTemplate_EM = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_EM.vue')
);
const EntityTemplate_Enum = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Enum.vue')
);
const EntityTemplate_Illuminance = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Illuminance.vue')
);
const EntityTemplate_Input = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Input.vue')
);
const EntityTemplate_IrDevice = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_IrDevice.vue')
);
const EntityTemplate_LedStrip = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_LedStrip.vue')
);
const EntityTemplate_Light = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Light.vue')
);
const EntityTemplate_Matter = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Matter.vue')
);
const EntityTemplate_Media = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Media.vue')
);
const EntityTemplate_Meter = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Meter.vue')
);
const EntityTemplate_Number = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Number.vue')
);
const EntityTemplate_Object = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Object.vue')
);
const EntityTemplate_Presence = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Presence.vue')
);
const EntityTemplate_PresenceZone = defineAsyncComponent(
    () =>
        import('@/components/entity-templates/EntityTemplate_PresenceZone.vue')
);
const EntityTemplate_Schedule = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Schedule.vue')
);
const EntityTemplate_Script = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Script.vue')
);
const EntityTemplate_Sensor = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Sensor.vue')
);
const EntityTemplate_Service = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Service.vue')
);
const EntityTemplate_Switch = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Switch.vue')
);
const EntityTemplate_Text = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Text.vue')
);
const EntityTemplate_Thermostat = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Thermostat.vue')
);
const EntityTemplate_Ui = defineAsyncComponent(
    () => import('@/components/entity-templates/EntityTemplate_Ui.vue')
);
const EntityTemplate_VirtualButton = defineAsyncComponent(
    () =>
        import('@/components/entity-templates/EntityTemplate_VirtualButton.vue')
);
const BTHomeDeviceEntityView = defineAsyncComponent(
    () => import('@/components/pages/devices/BTHomeDeviceEntityView.vue')
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface EntityActionCall {
    kind: 'entityAction';
    action: string;
    params?: Record<string, any>;
}

export type ActionRpc = EntityActionCall;

/**
 * Action handler called when a template emits an event. Returns a typed
 * entity action — every per-device op goes through Entity.InvokeAction.
 */
export type ActionHandler = (
    id: number,
    status: any,
    ...args: any[]
) => ActionRpc;

function entityAction(
    action: string,
    params?: Record<string, any>
): EntityActionCall {
    return {kind: 'entityAction', action, params};
}

export interface Tag {
    icon?: string;
    text: string;
}

export interface EntityProfileOverride {
    /** Override template component for this profile */
    template?: Component;
    /** Override or merge actions for this profile */
    actions?: Record<string, ActionHandler>;
    /** Override extra props for this profile */
    extraProps?: (entity: any) => Record<string, any>;
}

export interface EntityDef {
    /** FontAwesome icon class */
    icon: string;
    /** Board template component (null = use EntityWidget fallback) */
    template: Component | null;
    /** Event name → RPC handler. Keys must match the template's emit names exactly. */
    actions?: Record<string, ActionHandler>;
    /** Extra props to pass to the template beyond status/settings/canExecute */
    extraProps?: (entity: any) => Record<string, any>;
    /** Generate tags for widget description area. If undefined, generic builder is used. */
    tags?: (status: any, properties: any) => Tag[];
    /** Device-profile-specific overrides (e.g. 'dali' for DALI dimmers) */
    profiles?: Record<string, EntityProfileOverride>;
}

// ---------------------------------------------------------------------------
// Action helpers
//
// Closures return backend-owned entity actions or explicit backend RPC calls.
// ---------------------------------------------------------------------------

export type LightProfile = 'light' | 'cct' | 'rgb' | 'rgbw' | 'rgbcct';

/** Dimmer actions — backend Light.* namespace. */
function dimmerActions(_profile: LightProfile): Record<string, ActionHandler> {
    return {
        toggle: (_id, status) =>
            entityAction('setOutput', {on: !status?.output}),
        setBrightness: (_id, _s, value) =>
            value === 0
                ? entityAction('setOutput', {on: false})
                : entityAction('setBrightness', {brightness: value}),
        setTemp: (_id, _s, value) =>
            entityAction('setColorTemperature', {ct: value}),
        toggleAfter: (_id, status, seconds) =>
            entityAction('toggleAfter', {
                on: !status?.output,
                seconds
            })
    };
}

/** Smart bulb / LED controller — backend-owned action surface. */
function bulbActions(_profile: LightProfile): Record<string, ActionHandler> {
    return {
        toggle: (_id, status) =>
            entityAction('setOutput', {on: !status?.output}),
        setRgb: (_id, _s, rgb) => entityAction('setColor', {rgb}),
        setWhite: (_id, _s, value) => entityAction('setWhite', {white: value}),
        setBrightness: (_id, _s, value) =>
            value === 0
                ? entityAction('setOutput', {on: false})
                : entityAction('setBrightness', {brightness: value}),
        setCt: (_id, _s, value) =>
            entityAction('setColorTemperature', {ct: value}),
        setMode: (_id, _s, mode) => entityAction('setMode', {mode}),
        toggleAfter: (_id, status, seconds) =>
            entityAction('toggleAfter', {
                on: !status?.output,
                seconds
            })
    };
}

// ---------------------------------------------------------------------------
// Tag helpers
// ---------------------------------------------------------------------------

// Backend cury projection: status.vials[] resolves vial presence and level;
// raw slot fields still carry name/on/intensity/boost.
type ProjectedCuryVial = {
    slot: 'left' | 'right';
    present: boolean;
    level: number | null;
    stillReading: boolean;
};

function curyTags(status: any): Tag[] {
    const tags: Tag[] = [];
    const vials: ProjectedCuryVial[] = Array.isArray(status.vials)
        ? status.vials
        : [];
    const present = vials.filter((vial) => vial.present);

    for (const vial of present) {
        const slot = status.slots?.[vial.slot];
        const name = slot?.vial?.name || (vial.slot === 'left' ? 'L' : 'R');
        if (slot?.on)
            tags.push({
                text: `${name}: ${slot.intensity}%`,
                icon: 'fas fa-spray-can'
            });
        if (slot?.boost)
            tags.push({text: `${name} Boost`, icon: 'fas fa-rocket'});
    }

    if (status.away_mode)
        tags.push({text: 'Away', icon: 'fas fa-plane-departure'});

    for (const vial of present) {
        if (vial.level === null) continue;
        const label = vial.slot === 'left' ? 'L' : 'R';
        tags.push({text: `${label}:${vial.level}%`, icon: 'fas fa-vial'});
    }

    if (status.errors?.length > 0)
        tags.push({
            text: `${status.errors.length} error${status.errors.length > 1 ? 's' : ''}`,
            icon: 'fas fa-triangle-exclamation'
        });
    return tags;
}

function thermostatTags(status: any): Tag[] {
    const tags: Tag[] = [];
    if (status.current_C != null) tags.push({text: `${status.current_C}°C`});
    if (status.target_C != null)
        tags.push({text: `→ ${status.target_C}°C`, icon: 'fas fa-crosshairs'});
    if (status.output) tags.push({text: 'Heating', icon: 'fas fa-fire'});
    return tags;
}

function cameraTags(status: any): Tag[] {
    const tags: Tag[] = [];
    if (status?.motion)
        tags.push({text: 'Motion', icon: 'fas fa-person-walking'});
    // `recordings` is an object keyed by rec_id (present only while recording).
    if (status?.recordings && Object.keys(status.recordings).length > 0)
        tags.push({text: 'Recording', icon: 'fas fa-circle'});
    return tags;
}

function matterTags(status: any): Tag[] {
    const tags: Tag[] = [];
    if (status?.num_fabrics != null)
        tags.push({
            text: `${status.num_fabrics} Fabric${status.num_fabrics !== 1 ? 's' : ''}`,
            icon: 'fas fa-network-wired'
        });
    if (status?.commissionable)
        tags.push({text: 'Pairing', icon: 'fas fa-link'});
    return tags;
}

function lightTags(status: any): Tag[] {
    const tags: Tag[] = [];
    if (status?.errors?.length)
        tags.push({
            text: `${status.errors.length} error${status.errors.length > 1 ? 's' : ''}`,
            icon: 'fas fa-triangle-exclamation'
        });
    if (status?.flags?.includes('uncalibrated'))
        tags.push({text: 'Uncalibrated', icon: 'fas fa-sliders'});
    if (status?.output === true)
        tags.push({text: 'ON', icon: 'fas fa-power-off'});
    else if (status?.output === false)
        tags.push({text: 'OFF', icon: 'fas fa-power-off'});
    if (status?.brightness != null)
        tags.push({text: `${status.brightness}%`, icon: 'fas fa-sun'});
    if (status?.temp != null)
        tags.push({text: `${status.temp}K`, icon: 'fas fa-temperature-half'});
    if (status?.apower != null && status.apower !== 0)
        tags.push({text: `${status.apower} W`, icon: 'fas fa-bolt'});
    return tags;
}

function bulbTags(status: any): Tag[] {
    const tags: Tag[] = [];
    if (status?.errors?.length)
        tags.push({
            text: `${status.errors.length} error${status.errors.length > 1 ? 's' : ''}`,
            icon: 'fas fa-triangle-exclamation'
        });
    if (status?.output === true)
        tags.push({text: 'ON', icon: 'fas fa-power-off'});
    else if (status?.output === false)
        tags.push({text: 'OFF', icon: 'fas fa-power-off'});
    if (status?.brightness != null)
        tags.push({text: `${status.brightness}%`, icon: 'fas fa-sun'});
    if (status?.mode === 'cct' && status?.ct != null)
        tags.push({text: `${status.ct}K`, icon: 'fas fa-temperature-half'});
    if (status?.mode === 'rgb')
        tags.push({text: 'Color', icon: 'fas fa-palette'});
    if (status?.apower != null && status.apower !== 0)
        tags.push({text: `${status.apower} W`, icon: 'fas fa-bolt'});
    return tags;
}

function switchTags(status: any): Tag[] {
    const tags: Tag[] = [];
    if (status?.errors?.length)
        tags.push({
            text: `${status.errors.length} error${status.errors.length > 1 ? 's' : ''}`,
            icon: 'fas fa-triangle-exclamation'
        });
    if (status?.output === true)
        tags.push({text: 'ON', icon: 'fas fa-power-off'});
    else if (status?.output === false)
        tags.push({text: 'OFF', icon: 'fas fa-power-off'});
    if (status?.apower != null && status.apower !== 0)
        tags.push({text: `${status.apower} W`, icon: 'fas fa-bolt'});
    if (status?.voltage != null) tags.push({text: `${status.voltage} V`});
    if (status?.temperature?.tC != null)
        tags.push({
            text: `${status.temperature.tC}°C`,
            icon: 'fas fa-microchip'
        });
    return tags;
}

function mediaTags(status: any): Tag[] {
    const tags: Tag[] = [];
    const pb = status.playback;
    if (pb?.enable) tags.push({text: 'Playing', icon: 'fas fa-circle-play'});
    else tags.push({text: 'Stopped', icon: 'fas fa-circle-stop'});
    if (pb?.volume != null)
        tags.push({text: `Vol ${pb.volume}%`, icon: 'fas fa-volume-high'});
    return tags;
}

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

export const ENTITY_REGISTRY: Record<string, EntityDef> = {
    // --- Switches & relays ---
    switch: {
        icon: 'fas fa-toggle-on',
        template: EntityTemplate_Switch,
        actions: {
            toggle: (_id, status) =>
                entityAction('setOutput', {on: !status?.output}),
            toggleAfter: (_id, status, seconds) =>
                entityAction('toggleAfter', {
                    on: !status?.output,
                    seconds
                })
        },
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id
        }),
        tags: (status) => switchTags(status)
    },

    // --- Dimmers ---
    light: {
        icon: 'fas fa-light-ceiling',
        template: EntityTemplate_Light,
        actions: dimmerActions('light'),
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id
        }),
        tags: (status) => lightTags(status),
        profiles: {
            dali: {
                template: EntityTemplate_DaliLight,
                extraProps: (entity) => ({
                    shellyID: entity.source,
                    entityId: entity.id
                })
            }
        }
    },

    // --- Smart bulbs (all use Bulb template, different RPC types) ---
    cct: {
        icon: 'fas fa-lightbulb',
        template: EntityTemplate_Bulb,
        actions: bulbActions('cct'),
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id,
            rpcType: 'CCT'
        }),
        tags: (status) => bulbTags(status)
    },
    rgb: {
        icon: 'fas fa-palette',
        template: EntityTemplate_Bulb,
        actions: bulbActions('rgb'),
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id,
            rpcType: 'RGB'
        }),
        tags: (status) => bulbTags(status)
    },
    rgbw: {
        icon: 'fas fa-palette',
        template: EntityTemplate_Bulb,
        actions: bulbActions('rgbw'),
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id,
            rpcType: 'RGBW'
        }),
        tags: (status) => bulbTags(status)
    },
    rgbcct: {
        icon: 'fas fa-palette',
        template: EntityTemplate_Bulb,
        actions: bulbActions('rgbcct'),
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id,
            rpcType: 'RGBCCT'
        }),
        tags: (status) => bulbTags(status)
    },

    // --- Addressable LED strip (Pill `ledstrip` mode). Distinct from light/bulb. ---
    ledstrip: {
        icon: 'fas fa-bars',
        template: EntityTemplate_LedStrip,
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id,
            componentKey: `ledstrip:${entity.properties?.id ?? 0}`
        })
    },

    // --- Covers / rollers ---
    cover: {
        icon: 'fas fa-blinds',
        template: EntityTemplate_Cover,
        actions: {
            open: () => entityAction('open'),
            openDuration: (_id, _s, duration) =>
                entityAction('open', {duration}),
            stop: () => entityAction('stop'),
            close: () => entityAction('close'),
            closeDuration: (_id, _s, duration) =>
                entityAction('close', {duration}),
            setPosition: (_id, _s, pos) => entityAction('setPosition', {pos}),
            setTilt: (_id, _s, slat_pos) => entityAction('setTilt', {slat_pos})
        },
        extraProps: (entity) => ({
            favorites: entity.properties?.favorites,
            shellyID: entity.source,
            entityId: entity.id
        })
    },

    // --- Energy / power meters ---
    em: {
        icon: 'fas fa-meter-bolt',
        template: EntityTemplate_EM,
        extraProps: (entity) => ({entity})
    },
    em1: {
        icon: 'fas fa-meter-bolt',
        template: EntityTemplate_Meter,
        extraProps: (entity) => ({
            shellyID: entity.source
        })
    },
    pm1: {
        icon: 'fas fa-meter-bolt',
        template: EntityTemplate_Meter,
        extraProps: (entity) => ({
            shellyID: entity.source
        })
    },

    // --- Sensors ---
    temperature: {
        icon: 'fas fa-thermometer-half',
        template: EntityTemplate_Sensor,
        extraProps: (entity) => ({
            shellyID: entity.source,
            sensorType: 'temperature'
        })
    },
    humidity: {
        icon: 'fas fa-droplet-degree',
        template: EntityTemplate_Sensor,
        extraProps: (entity) => ({
            shellyID: entity.source,
            sensorType: 'humidity'
        })
    },
    flood: {
        icon: 'fas fa-droplet-percent',
        template: EntityTemplate_Sensor,
        tags: (status) => {
            const errors = status?.errors as string[] | undefined;
            if (errors?.includes('cable_unplugged'))
                return [
                    {text: 'Cable fault', icon: 'fas fa-triangle-exclamation'}
                ];
            if (status?.alarm === true)
                return [{text: 'FLOOD', icon: 'fas fa-water'}];
            if (status?.mute)
                return [{text: 'Muted', icon: 'fas fa-bell-slash'}];
            return [];
        },
        extraProps: (entity) => ({shellyID: entity.source, sensorType: 'flood'})
    },
    smoke: {
        icon: 'fas fa-sensor-fire',
        template: EntityTemplate_Sensor,
        actions: {
            mute: (_id, _s, value: boolean) =>
                entityAction('mute', {mute: value})
        },
        extraProps: (entity) => ({shellyID: entity.source, sensorType: 'smoke'})
    },
    devicepower: {
        icon: 'fas fa-battery-three-quarters',
        template: EntityTemplate_Sensor,
        extraProps: (entity) => ({
            shellyID: entity.source,
            sensorType: 'devicepower'
        })
    },
    voltmeter: {
        icon: 'fas fa-meter',
        template: EntityTemplate_Sensor,
        extraProps: (entity) => ({
            shellyID: entity.source,
            sensorType: 'voltmeter'
        })
    },

    // --- Inputs ---
    input: {
        icon: 'fas fa-sensor',
        template: EntityTemplate_Input,
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id
        })
    },

    // --- BTHome sensors ---
    bthomesensor: {
        icon: 'fas fa-thermometer-half',
        template: EntityTemplate_BthomeSensor,
        extraProps: (entity) => ({
            objName: entity.properties?.objName,
            unit: entity.properties?.unit,
            sensorType: entity.properties?.sensorType,
            shellyID: entity.source
        })
    },

    // --- Cury (Scent Diffuser) ---
    cury: {
        icon: 'fas fa-spray-can',
        template: EntityTemplate_Cury,
        actions: {
            'toggle-slot': (_id, _s, slot, on) =>
                entityAction('setSlot', {slot, on}),
            'set-intensity': (_id, _s, slot, intensity) =>
                entityAction('setIntensity', {slot, intensity}),
            boost: (_id, _s, slot) =>
                entityAction('setBoost', {slot, on: true}),
            'stop-boost': (_id, _s, slot) =>
                entityAction('setBoost', {slot, on: false}),
            'set-ambient-color': (_id, _s, rgb) =>
                entityAction('setAmbientColor', {rgb}),
            'toggle-away-mode': (_id, _s, enabled) =>
                entityAction('setAwayMode', {on: enabled}),
            'set-mode': (_id, _s, mode) =>
                entityAction('setCuryMode', {
                    mode: mode === 'null' ? null : mode
                })
        },
        extraProps: (entity) => ({
            shellyID: entity.source
        }),
        tags: (status) => curyTags(status)
    },

    // --- Wall Display components ---
    illuminance: {
        icon: 'fas fa-brightness',
        template: EntityTemplate_Illuminance,
        extraProps: (entity) => ({shellyID: entity.source}),
        tags: () => []
    },
    occupancy: {
        icon: 'fas fa-person-walking',
        template: EntityTemplate_Sensor,
        tags: (status) =>
            status?.value
                ? [{text: 'Occupied', icon: 'fas fa-person-walking'}]
                : []
    },
    thermostat: {
        icon: 'fas fa-temperature-arrow-up',
        template: EntityTemplate_Thermostat,
        extraProps: (entity) => ({shellyID: entity.source}),
        actions: {
            toggle: (_id, status) =>
                entityAction('setEnabled', {
                    enabled: !(status?.enable ?? false)
                }),
            'set-target': (_id, _s, target_C) =>
                entityAction('setTarget', {target_C})
        },
        tags: (status) => thermostatTags(status)
    },
    media: {
        icon: 'fas fa-speaker',
        template: EntityTemplate_Media,
        extraProps: (entity) => ({
            shellyID: entity.source
        }),
        actions: {
            'play-pause': () => entityAction('playPause'),
            prev: () => entityAction('previous'),
            next: () => entityAction('next'),
            'set-volume': (_id, _s, volume) =>
                entityAction('setVolume', {volume}),
            'play-favourite': (_id, _s, favouriteId) =>
                entityAction('playFavourite', {favouriteId}),
            'radio-next': () => entityAction('playNextFavourite'),
            'radio-prev': () => entityAction('playPreviousFavourite'),
            'radio-stop': () => entityAction('radioStop')
        },
        tags: (status) => mediaTags(status)
    },
    ui: {
        icon: 'fas fa-display',
        template: EntityTemplate_Ui,
        actions: {
            'set-screen': (_id, _s, screen) =>
                entityAction('setScreen', {screen}),
            swipe: (_id, _s, direction) => entityAction('swipe', {direction}),
            tap: () => entityAction('tap')
        },
        extraProps: (entity) => ({shellyID: entity.source}),
        tags: () => []
    },
    matter: {
        icon: 'fas fa-qrcode',
        template: EntityTemplate_Matter,
        actions: {
            toggle: (_id, _s, enable) =>
                entityAction('setEnabled', {enabled: enable})
        },
        extraProps: (entity) => ({
            shellyID: entity.source
        }),
        tags: (status) => matterTags(status)
    },

    // --- Camera ---
    camera: {
        icon: 'fas fa-camera-cctv',
        template: EntityTemplate_Camera,
        extraProps: (entity) => ({
            shellyID: entity.source
        }),
        actions: {
            'toggle-arm': (_id, _s, armed: boolean) =>
                entityAction('setArmed', {armed}),
            'toggle-privacy': (_id, _s, privacy: boolean) =>
                entityAction('setPrivacy', {privacy}),
            capture: () => entityAction('capture'),
            'start-recording': () => entityAction('startRecording'),
            'stop-recording': () => entityAction('stopRecording')
        },
        tags: (status) => cameraTags(status)
    },

    // --- IR controller appliance slot (irdevice:N, e.g. Gen4 IRG4) ---
    // Informational first pass: IRCode.Emit addressing is undocumented on the
    // pre-release firmware, so no actions are declared — the backend composes
    // the entity from the irdevice:N key alone (see docs/devices/).
    irdevice: {
        icon: 'fas fa-signal-stream',
        template: EntityTemplate_IrDevice,
        actions: {
            learn: () => entityAction('learn')
        },
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityName: entity.name
        }),
        tags: () => []
    },

    // --- Virtual components ---
    boolean: {
        icon: 'fas fa-toggle-on',
        template: EntityTemplate_Boolean,
        actions: {
            set: (_id, _s, value: boolean) => entityAction('setValue', {value})
        },
        extraProps: (entity) => ({
            view: entity.properties?.view,
            labelTrue: entity.properties?.labelTrue,
            labelFalse: entity.properties?.labelFalse
        })
    },
    number: {
        icon: 'fas fa-hashtag',
        template: EntityTemplate_Number,
        actions: {
            set: (_id, _s, value: number) => entityAction('setValue', {value})
        },
        extraProps: (entity) => ({
            view: entity.properties?.view,
            unit: entity.properties?.unit,
            min: entity.properties?.min,
            max: entity.properties?.max,
            step: entity.properties?.step
        })
    },
    text: {
        icon: 'fas fa-font',
        template: EntityTemplate_Text,
        actions: {
            set: (_id, _s, value: string) => entityAction('setValue', {value})
        },
        extraProps: (entity) => ({
            view: entity.properties?.view,
            maxLength: entity.properties?.maxLength
        })
    },
    enum: {
        icon: 'fas fa-list',
        template: EntityTemplate_Enum,
        actions: {
            set: (_id, _s, value: string) => entityAction('setValue', {value})
        },
        extraProps: (entity) => ({
            view: entity.properties?.view,
            options: entity.properties?.options
        })
    },
    button: {
        icon: 'fas fa-hand-pointer',
        template: EntityTemplate_VirtualButton,
        actions: {
            // Firmware requires the press kind; the template always sends one.
            press: (_id, _status, event?: string) =>
                entityAction('press', {event: event ?? 'single_push'})
        }
    },
    group: {
        icon: 'fas fa-object-group',
        // Async keeps the group template out of the main registry chunk.
        template: defineAsyncComponent(
            () =>
                import('@/components/entity-templates/EntityTemplate_Group.vue')
        ),
        extraProps: (entity) => ({
            source: entity.source,
            members: entity.properties?.members,
            lookup: entityMemberLookup
        }),
        tags: (status, properties) => {
            const tags: Tag[] = [];
            // `status.value` is live; `properties.members` is a compose snapshot.
            const members = Array.isArray(status?.value)
                ? status.value
                : properties?.members;
            if (Array.isArray(members))
                tags.push({text: `${members.length} members`});
            return tags;
        }
    },

    // --- Camera zones ---
    camerazone: {
        icon: 'fas fa-camera-security',
        template: EntityTemplate_CameraZone,
        extraProps: (entity) => ({shellyID: entity.source}),
        tags: (status) => {
            const tags: Tag[] = [];
            if (status?.motion === true)
                tags.push({text: 'Motion', icon: 'fas fa-person-walking'});
            else if (status?.motion === false)
                tags.push({text: 'Clear', icon: 'fas fa-check-circle'});
            return tags;
        }
    },

    // --- Presence sensor ---
    presence: {
        icon: 'fas fa-sensor',
        template: EntityTemplate_Presence,
        extraProps: (entity) => ({shellyID: entity.source}),
        tags: () => []
    },
    presencezone: {
        icon: 'fas fa-radar',
        template: EntityTemplate_PresenceZone,
        extraProps: (entity) => ({shellyID: entity.source}),
        tags: (status) => {
            const tags: Tag[] = [];
            if (status?.value === true)
                tags.push({text: 'Occupied', icon: 'fas fa-person'});
            else if (status?.value === false)
                tags.push({
                    text: 'Empty',
                    icon: 'fas fa-person-walking-dashed-line-arrow-right'
                });
            if (status?.num_objects > 0)
                tags.push({
                    text: `${status.num_objects} object${status.num_objects > 1 ? 's' : ''}`
                });
            return tags;
        }
    },

    // --- Schedule (device-level service, one per device) ---
    schedule: {
        icon: 'fas fa-calendar-days',
        template: EntityTemplate_Schedule,
        extraProps: (entity) => ({
            shellyID: entity.source
        }),
        tags: () => []
    },

    // --- BLU TRV ---
    blutrv: {
        icon: 'fas fa-pipe-valve',
        template: EntityTemplate_BluTrv,
        actions: {
            'start-boost': (_id, _s, duration) =>
                entityAction('startBoost', {duration}),
            'clear-boost': () => entityAction('clearBoost')
        },
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id
        }),
        tags: (status) => {
            const tags: Tag[] = [];
            if (status?.errors?.length)
                tags.push({
                    text: status.errors
                        .map((e: string) => e.replace(/_/g, ' '))
                        .join(', '),
                    icon: 'fas fa-triangle-exclamation'
                });
            if (status?.connected === false)
                tags.push({text: 'Disconnected', icon: 'fas fa-link-slash'});
            return tags;
        }
    },

    // --- BLU Gateway ---
    blugw: {
        icon: 'fas fa-tower-broadcast',
        template: EntityTemplate_BluGw,
        extraProps: (entity) => ({shellyID: entity.source}),
        tags: (_status, properties) => {
            const tags: Tag[] = [];
            if (properties?.sys_led_enable === false)
                tags.push({text: 'LED Off', icon: 'fas fa-lightbulb-slash'});
            return tags;
        }
    },

    // --- BTHome Device (physical BLE device) ---
    bthomedevice: {
        icon: 'fab fa-bluetooth-b',
        template: BTHomeDeviceEntityView,
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityProperties: entity.properties
        }),
        tags: () => []
    },

    // --- BTHome Controls (learned BLE remote buttons/dimmers) ---
    bthomecontrol: {
        icon: 'fas fa-gamepad',
        template: null,
        tags: () => []
    },

    // --- XT1 Service devices (Powered by Shelly / Shelly X) ---
    service: {
        icon: 'fas fa-microchip',
        template: EntityTemplate_Service,
        extraProps: (entity) => ({
            entityId: entity.id,
            shellyID: entity.source,
            entityProperties: entity.properties
        }),
        tags: () => []
    },

    // --- Backend-composed types without a bespoke board template ---
    // These mirror the backend COMPONENT_REGISTRY generic pass-throughs and
    // the `object` virtual component (backend/src/modules/devices/services/EntityComposer.ts).
    // Each is a real Shelly component; the entry gives the device board a
    // meaningful icon and the generic EntityWidget tag builder instead of the
    // default 'fas fa-power-off' fallback. template:null → generic widget
    // (same pattern as `group` / `bthomecontrol`). No actions are declared —
    // these expose no controllable surface here.

    // Virtual Object component — structured JSON container (e.g. XT1 /
    // EV-charger phase_info). Shelly Gen2+ virtual component "Object".
    object: {
        icon: 'fas fa-cube',
        template: EntityTemplate_Object
    },
    // Battery Monitor — SOC, SOH, voltage, errors (Shelly BM.* component).
    // Maintenance verbs are irreversible; the template confirms before emitting.
    bm: {
        icon: 'fas fa-car-battery',
        template: EntityTemplate_BM,
        actions: {
            resetCounters: () => entityAction('resetCounters'),
            resetCharge: () => entityAction('resetCharge'),
            replaceBattery: () => entityAction('replaceBattery')
        },
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id
        }),
        tags: (status): Tag[] => {
            const t: Tag[] = [];
            if (typeof status?.soc === 'number')
                t.push({text: `${status.soc}%`, icon: 'fas fa-battery-half'});
            if (typeof status?.soh === 'number')
                t.push({
                    text: `SoH ${status.soh}%`,
                    icon: 'fas fa-heart-pulse'
                });
            if ((status?.errors?.length ?? 0) > 0)
                t.push({
                    text: 'Fault',
                    icon: 'fas fa-triangle-exclamation'
                });
            return t;
        }
    },
    // Circuit Breaker (Shelly CB.* component). Two-way relay: CB.Set output
    // true/false. A safety-latched trip blocks remote re-engage (reset lever).
    cb: {
        icon: 'fas fa-bolt-slash',
        template: EntityTemplate_CB,
        actions: {
            setOutput: (_id, _status, on: boolean) =>
                entityAction('setOutput', {on})
        },
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id
        }),
        tags: (status): Tag[] => {
            const t: Tag[] = [];
            if (status?.output === true)
                t.push({text: 'On', icon: 'fas fa-bolt'});
            else if (status?.output === false)
                t.push({text: 'Off', icon: 'fas fa-bolt-slash'});
            if (status?.safety || (status?.errors?.length ?? 0) > 0)
                t.push({
                    text: 'Safety trip',
                    icon: 'fas fa-triangle-exclamation'
                });
            return t;
        }
    },
    // Fan — on/off + speed (Shelly Fan.* component).
    fan: {
        icon: 'fas fa-fan',
        template: null
    },
    // Local Network Messaging — device-to-device messaging instances
    // (Shelly LNM.* preview component; tx/rx stats).
    lnm: {
        icon: 'fas fa-message-lines',
        template: null
    },
    // Zigbee bridge — Gen4 native Zigbee mesh (Shelly Zigbee.* component).
    zigbee: {
        icon: 'fas fa-share-nodes',
        template: null
    },
    // The Pill — USB-C peripheral hub (onewire temp/humidity + analog;
    // Shelly Pill.* component).
    pill: {
        icon: 'fas fa-microchip',
        template: null
    },
    // DALI fixture/group — standalone DALI lighting bus component
    // (Shelly DALI.* component; the dimmer profile is handled under `light`).
    dali: {
        icon: 'fas fa-lightbulb',
        template: null
    },
    // Modbus connector — device-side Modbus TCP/RTU (Shelly Modbus.* component).
    modbus: {
        icon: 'fas fa-plug',
        template: null
    },
    // Script — mJS scripting on Gen2+ devices (Shelly Script.* component).
    // start/stop map to Script.Start / Script.Stop in the backend action adapter.
    script: {
        icon: 'fas fa-code',
        template: EntityTemplate_Script,
        actions: {
            start: () => entityAction('start'),
            stop: () => entityAction('stop')
        },
        extraProps: (entity) => ({
            shellyID: entity.source,
            entityId: entity.id
        }),
        tags: (status): Tag[] => {
            const t: Tag[] = [
                status?.running
                    ? {text: 'Running', icon: 'fas fa-play'}
                    : {text: 'Stopped', icon: 'fas fa-stop'}
            ];
            if ((status?.errors?.length ?? 0) > 0)
                t.push({
                    text: 'Fault',
                    icon: 'fas fa-triangle-exclamation'
                });
            return t;
        }
    }
    // emdata/em1data are not composed as entities — they are historical energy
    // counter stores read straight from the raw emdata:N / em1data:N status by
    // the em/em1 meter card, so no registry entry (and no card) is needed.
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Get the icon class for an entity type. For BTHome sensors, uses centralized bthome config. */
export function getEntityIcon(
    type: string,
    properties?: Record<string, any>
): string {
    if (
        (type === 'bthomesensor' || type === 'bthomedevice') &&
        properties?.objName
    ) {
        return getBThomeIcon(properties.objName);
    }
    return ENTITY_REGISTRY[type]?.icon ?? 'fas fa-power-off';
}

export function getPredefinedImageForEntity(
    entityType?: string,
    properties?: Record<string, any>
) {
    if (!entityType) return '/images/branding/shelly_logo.png';
    return getEntityIcon(entityType, properties);
}

/** What a group template needs to render its members; handed to it as a prop. */
export const entityMemberLookup = {
    template: (type: string, profile?: string) =>
        getEntityTemplate(type, profile),
    icon: (type: string, properties?: Record<string, any>) =>
        getEntityIcon(type, properties),
    extraProps: (type: string, profile?: string) =>
        getEntityExtraProps(type, profile),
    actions: (type: string, profile?: string) => getEntityActions(type, profile)
};

/** Get the board template component for an entity type, with optional profile override. */
export function getEntityTemplate(
    type: string,
    profile?: string
): Component | undefined {
    const def = ENTITY_REGISTRY[type];
    if (!def) return undefined;
    if (profile && def.profiles?.[profile]?.template) {
        return def.profiles[profile].template;
    }
    return def.template ?? undefined;
}

/** Get the full entity definition, or undefined for unknown types. */
export function getEntityDef(type: string): EntityDef | undefined {
    return ENTITY_REGISTRY[type];
}

/**
 * Resolve the effective actions for an entity type + profile.
 * Profile actions are merged on top of the base actions.
 */
export function getEntityActions(
    type: string,
    profile?: string
): Record<string, ActionHandler> | undefined {
    const def = ENTITY_REGISTRY[type];
    if (!def) return undefined;
    const base = def.actions ?? {};
    if (profile && def.profiles?.[profile]?.actions) {
        return {...base, ...def.profiles[profile].actions};
    }
    return Object.keys(base).length ? base : undefined;
}

/**
 * Resolve the effective extraProps for an entity type + profile.
 * Profile extraProps override the base.
 */
export function getEntityExtraProps(
    type: string,
    profile?: string
): ((entity: any) => Record<string, any>) | undefined {
    const def = ENTITY_REGISTRY[type];
    if (!def) return undefined;
    if (profile && def.profiles?.[profile]?.extraProps) {
        return def.profiles[profile].extraProps;
    }
    return def.extraProps;
}

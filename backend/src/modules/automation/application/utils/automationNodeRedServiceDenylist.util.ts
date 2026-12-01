import type {NodeRedServiceCall} from '../../public/types/automation.types';

// Settings that move a device off FM, open it to other networks or reset security; ordinary control stays.
const DEVICE_CONNECTIVITY_WRITES = [
    'ble.setconfig',
    'bthome.device.setkey',
    'cloud.setconfig',
    'eth.setconfig',
    'matter.factoryreset',
    'matter.setconfig',
    'modbus.setconfig',
    'mqtt.setconfig',
    'shelly.resetwificonfig',
    'sys.restoresettings',
    'sys.setconfig',
    'sys.setdebugconfig',
    'wifi.savednetworks.delete',
    'wifi.setconfig',
    'ws.setconfig',
    'zigbee.setconfig'
] as const;

// A script can call any local method, bypassing every line here; code can hold secrets, so no GetCode.
const DEVICE_SCRIPT_WRITES = [
    'script.create',
    'script.delete',
    'script.eval',
    'script.getcode',
    'script.putcode',
    'script.setconfig',
    'script.start',
    'script.stop'
] as const;

// Flows may send (channel.Test) but never change who gets told what; the notification namespace is refused whole.
const NOTIFICATION_SETUP_WRITES = [
    'channel.create',
    'channel.delete',
    'channel.resethealth',
    'channel.update',
    'notification_policy.reset',
    'notification_policy.setpolicy'
] as const;

// Deeper wrapping than this is refused outright rather than walked.
const MAX_CALL_DEPTH = 4;

/** Lowercase; the dispatcher lowercases method names before routing. */
const NODE_RED_SERVICE_DENYLIST = {
    // Areas that hand out access, touch raw data or change device secrets: no business for an automation.
    namespaces: [
        'admin',
        'assignment',
        'auth',
        'credential',
        'deviceingress',
        'domain_policy',
        'filetransfer',
        'http',
        'identity',
        'notification',
        'ota',
        'permission',
        'persona',
        'plugin',
        'security',
        'user',
        'user_group'
    ],
    // Reads are fine, changes are not; device webhooks would let a flow point a device at any URL.
    readOnlyNamespaces: ['firmware', 'webhook'],
    methods: [
        'alexa.disable',
        'alexa.enable',
        'certificate.delete',
        'certificate.export',
        'certificate.import',
        'certificate.issuedevicecert',
        'certificate.pushtodevices',
        'certificate.signcsr',
        'policy.resetdefault',
        'policy.updatedefaults',
        'shelly.factoryreset',
        'shelly.resetauthcode',
        'shelly.setauth',
        'shelly.update',
        'system.bootstrap',
        'system.dbwrites.set',
        'system.log.setlevel',
        'system.observability.reset',
        'system.observability.set',
        'trv.updatefirmware',
        'waitingroom.quarantine',
        ...DEVICE_CONNECTIVITY_WRITES,
        ...DEVICE_SCRIPT_WRITES,
        ...NOTIFICATION_SETUP_WRITES
    ],
    methodPrefixes: ['shelly.put'],
    // These forward params.method to a device; the inner method is checked too.
    forwardingMethods: [
        'bluassist.call',
        'device.call',
        'device.callmany',
        'gattc.call',
        'trv.call'
    ],
    // These store calls[] the device runs later; each one is checked.
    storedCallMethods: ['schedule.create', 'schedule.update']
} as const;

const READ_PREFIXES = ['get', 'list', 'describe', 'check'];

function namespaceOf(method: string): string {
    const dot = method.indexOf('.');
    return dot < 0 ? method : method.slice(0, dot);
}

function isReadMethod(method: string): boolean {
    const submethod = method.slice(method.indexOf('.') + 1);
    return READ_PREFIXES.some((prefix) => submethod.startsWith(prefix));
}

function isDeniedName(method: string): boolean {
    const list = NODE_RED_SERVICE_DENYLIST;
    const namespace = namespaceOf(method);
    if ((list.namespaces as readonly string[]).includes(namespace)) {
        return true;
    }
    if ((list.methods as readonly string[]).includes(method)) return true;
    if (list.methodPrefixes.some((prefix) => method.startsWith(prefix))) {
        return true;
    }
    return (
        (list.readOnlyNamespaces as readonly string[]).includes(namespace) &&
        !isReadMethod(method)
    );
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined;
}

function callFrom(value: unknown): NodeRedServiceCall | undefined {
    const record = asRecord(value);
    const method = record?.method;
    if (typeof method !== 'string') return undefined;
    return {method, params: record?.params};
}

function forwardedCalls(params: unknown): NodeRedServiceCall[] {
    const inner = callFrom(params);
    return inner ? [inner] : [];
}

function storedCalls(params: unknown): NodeRedServiceCall[] {
    const calls = asRecord(params)?.calls;
    if (!Array.isArray(calls)) return [];
    return calls.map(callFrom).filter((call) => call !== undefined);
}

function includesMethod(list: readonly string[], method: string): boolean {
    return list.includes(method);
}

function nestedCalls(call: NodeRedServiceCall): NodeRedServiceCall[] {
    const method = call.method.trim().toLowerCase();
    const list = NODE_RED_SERVICE_DENYLIST;
    if (includesMethod(list.forwardingMethods, method)) {
        return forwardedCalls(call.params);
    }
    if (includesMethod(list.storedCallMethods, method)) {
        return storedCalls(call.params);
    }
    return [];
}

function isDeniedAtDepth(call: NodeRedServiceCall, depth: number): boolean {
    if (isDeniedName(call.method.trim().toLowerCase())) return true;
    const inner = nestedCalls(call);
    if (inner.length === 0) return false;
    if (depth >= MAX_CALL_DEPTH) return true;
    return inner.some((next) => isDeniedAtDepth(next, depth + 1));
}

/** True when the service account must not run this call, however wrapped. */
export function isDeniedForNodeRedService(call: NodeRedServiceCall): boolean {
    return isDeniedAtDepth(call, 0);
}

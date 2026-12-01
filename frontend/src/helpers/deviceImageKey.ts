import type {shelly_device_t} from '@/types';

// CDN image key: modular devices (XT1 service / XMOD product) key by their
// service/product code, not the base model. Falls back to the model SKU.
export function deviceImageSku(
    deviceInfo: NonNullable<shelly_device_t['info']>
): string | undefined {
    const jwt = deviceInfo.jwt;
    if (jwt != null && typeof jwt === 'object') {
        const svcType = jwt?.xt1?.svc0?.type;
        if (typeof svcType === 'string') return svcType;
        const prefix = jwt.p;
        if (typeof prefix === 'string' && prefix.length > 0) return prefix;
    }
    return deviceInfo.model;
}

const DEVICE_IMAGE_MODEL_ALIASES: Readonly<Record<string, string>> = {
    'S4PL-10416EU': 'S4PL-00416EU'
};

// Device-reported keys become URL path segments; anything else is no image key.
const SAFE_IMAGE_KEY = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

export function normalizeDeviceImageModel(model: string): string | undefined {
    if (!SAFE_IMAGE_KEY.test(model)) return undefined;
    model = DEVICE_IMAGE_MODEL_ALIASES[model] ?? model;
    if (
        model.length > 5 &&
        model.charAt(2) === 'S' &&
        model.charAt(3) === 'W' &&
        model.charAt(5) !== '0'
    ) {
        const temp = model.split('');
        temp[5] = '0';
        model = temp.join('');
    }
    return model;
}

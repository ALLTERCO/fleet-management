import {McpError} from '../types/aiAssistantMcp.error';

// Unwrap device.Call and judge the inner method; unknown or nested ones are refused
export function unwrapDeviceCall(req: {
    method: string;
    params?: Record<string, unknown>;
}): {method: string; params: Record<string, unknown>} {
    const params = req.params ?? {};
    const name = req.method.trim().toLowerCase();
    // CallMany is judged by its inner method too, or a batch could exceed a single call
    const many = name === 'device.callmany';
    if (name !== 'device.call' && !many) {
        return {method: req.method, params};
    }
    const outer = many ? 'device.CallMany' : 'device.Call';
    const inner = String(params.method ?? '').trim();
    if (!inner.includes('.')) {
        throw new McpError(
            'invalid_params',
            `${outer} requires a "method" naming the device RPC to run`,
            {tool: 'fm_write', method: outer}
        );
    }
    const innerParams = (params.params ?? {}) as Record<string, unknown>;
    if (typeof innerParams !== 'object' || innerParams === null) {
        throw new McpError(
            'invalid_params',
            `${outer} params must be an object`,
            {tool: 'fm_write', method: outer}
        );
    }
    // Keep the selector on the outer envelope so approval binds to the exact device set
    return {
        method: inner,
        params: many
            ? {shellyIDs: params.shellyIDs, ...innerParams}
            : {shellyID: params.shellyID, ...innerParams}
    };
}

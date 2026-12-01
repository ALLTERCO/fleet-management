import {observabilityEventLog} from './ports/eventLog.slot';

import type {ObservabilityEventLog} from './observabilityEventLog.service';

type Api = ObservabilityEventLog;

export function recordRpcError(
    ...args: Parameters<Api['recordRpcError']>
): void {
    observabilityEventLog().recordRpcError(...args);
}

export function getRpcErrors(
    ...args: Parameters<Api['getRpcErrors']>
): ReturnType<Api['getRpcErrors']> {
    return observabilityEventLog().getRpcErrors(...args);
}

export function recordInitFailure(
    ...args: Parameters<Api['recordInitFailure']>
): void {
    observabilityEventLog().recordInitFailure(...args);
}

export function getInitFailures(
    ...args: Parameters<Api['getInitFailures']>
): ReturnType<Api['getInitFailures']> {
    return observabilityEventLog().getInitFailures(...args);
}

export function recordWsMessage(
    ...args: Parameters<Api['recordWsMessage']>
): void {
    observabilityEventLog().recordWsMessage(...args);
}

export function getWsMessageTypes(
    ...args: Parameters<Api['getWsMessageTypes']>
): ReturnType<Api['getWsMessageTypes']> {
    return observabilityEventLog().getWsMessageTypes(...args);
}

export function resetEventLog(...args: Parameters<Api['resetEventLog']>): void {
    observabilityEventLog().resetEventLog(...args);
}

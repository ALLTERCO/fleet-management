import {parseDeviceFrame} from '@platform/shared/utils/escapeUnsafeText';
import {truncateSafeDetail} from '@platform/shared/utils/redaction';

import {
    hasStatusFields,
    parseInitFrame,
    recordValue
} from '../../utils/deviceConnectionWaitingRoomSafeDetail.util';
import {sanitizeStatus} from '../WaitingRoom/sanitize';

import type {IngressSafeDetailInput} from '../../types/deviceConnectionWaitingRoomSafeDetail.types';
import type {SanitizedStatusShape} from '../../types/WaitingRoom/types';

export function buildIngressSafeDetail(
    input: IngressSafeDetailInput
): Record<string, unknown> {
    const detail: Record<string, unknown> = {
        reportedExternalId: input.reportedExternalId,
        request: truncateSafeDetail(input.requestSummary, input.maxBytes)
    };
    const frame = parseInitFrame(input.rawData);
    const status = sanitizeStatus(recordValue(frame.value, 'params') ?? {});
    if (hasStatusFields(status)) detail.status = status;
    // The values are kept in their escaped form; this tells a reader why.
    if (frame.sanitized) detail.sanitized = true;
    return detail;
}

export function statusFromSafeDetail(
    safeDetail: Record<string, unknown>
): SanitizedStatusShape {
    return sanitizeStatus(recordValue(safeDetail, 'status') ?? {});
}

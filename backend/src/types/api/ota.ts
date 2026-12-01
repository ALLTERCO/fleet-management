// OTA.* Describe surface: staged firmware update (url-based Update or chunked
// Start/Write/Commit). The shapes live in ota.dto.ts.

import {DescribeBuilder, type DescribeOutput} from './_describe';
import {dtoSchema} from './_dtoClass';
import {
    OtaDataParamsDto,
    OtaShellyOnlyParamsDto,
    OtaStartParamsDto,
    OtaUpdateParamsDto,
    OtaWriteParamsDto
} from './ota.dto';

import type {JsonSchema} from './_schema';

const RESP_NULL: JsonSchema = {type: 'null'};
const RESP_OPAQUE: JsonSchema = {
    type: 'object',
    description: 'Device-defined response.'
};
const PERM_EXECUTE = {component: 'devices', operation: 'execute' as const};

const b = new DescribeBuilder('ota', {
    kind: 'device',
    description:
        'Relay staged firmware updates to a Shelly device via url-based or chunked upload.'
});

b.registerMethod('Update', {
    params: dtoSchema(OtaUpdateParamsDto),
    response: RESP_OPAQUE,
    permission: PERM_EXECUTE,
    description: 'OTA.Update — start url-based firmware update.'
});

b.registerMethod('Start', {
    params: dtoSchema(OtaStartParamsDto),
    response: RESP_NULL,
    permission: PERM_EXECUTE,
    description: 'OTA.Start — begin a chunked firmware upload of `size` bytes.'
});

b.registerMethod('Write', {
    params: dtoSchema(OtaWriteParamsDto),
    response: RESP_OPAQUE,
    permission: PERM_EXECUTE,
    description: 'OTA.Write — write a base64 chunk at offset.'
});

b.registerMethod('Data', {
    params: dtoSchema(OtaDataParamsDto),
    response: RESP_OPAQUE,
    permission: PERM_EXECUTE,
    description: 'OTA.Data — append the next sequential base64 chunk.'
});

b.registerMethod('Commit', {
    params: dtoSchema(OtaShellyOnlyParamsDto),
    response: RESP_OPAQUE,
    permission: PERM_EXECUTE,
    description: 'OTA.Commit — finalize the chunked upload and reboot.'
});

b.registerMethod('Abort', {
    params: dtoSchema(OtaShellyOnlyParamsDto),
    response: RESP_NULL,
    permission: PERM_EXECUTE,
    description: 'OTA.Abort — cancel an active chunked upload.'
});

b.registerMethod('Revert', {
    params: dtoSchema(OtaShellyOnlyParamsDto),
    response: RESP_OPAQUE,
    permission: PERM_EXECUTE,
    description: 'OTA.Revert — roll back to the previous firmware image.'
});

export const OTA_DESCRIBE: DescribeOutput = b.build();

// operations' functions for other modules (TARGET 6.1): every method
// forwards to today's internal function; nothing is kept here.
import {Injectable} from '@nestjs/common';

import {DeviceRelationshipsService} from '../../application/services/deviceRelationships';

import type {
    DeviceRelationshipsQueryResponse,
    DeviceRelationshipsResponse
} from '../../../../types/api/device';
import type {
    DeviceRelationshipsInput,
    DeviceRelationshipsQueryInput
} from '../types/operations.types';

@Injectable()
export class OperationsFacade {
    public constructor(
        private readonly relationships: DeviceRelationshipsService
    ) {}

    public getDeviceRelationships(
        input: DeviceRelationshipsInput
    ): Promise<DeviceRelationshipsResponse> {
        return this.relationships.getDeviceRelationships(input);
    }

    public queryDeviceRelationships(
        input: DeviceRelationshipsQueryInput
    ): Promise<DeviceRelationshipsQueryResponse> {
        return this.relationships.queryDeviceRelationships(input);
    }
}

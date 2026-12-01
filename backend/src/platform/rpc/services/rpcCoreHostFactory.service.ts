import {Injectable} from '@nestjs/common';

import {RpcCoreHostController} from '../controllers/rpcCoreHost.controller';
import {RpcCorePermissionEvaluator} from './rpcCorePermissionEvaluator.service';

import type {RpcHostBuilding} from '../types/rpcCoreHosts.types';
import type {RpcControllerOptions} from '../utils/rpcCoreController.util';

/** Builds the host of a controller, with the evaluator its permission questions go to. */
@Injectable()
export class RpcCoreHostFactory implements RpcHostBuilding {
    public constructor(
        private readonly evaluator: RpcCorePermissionEvaluator
    ) {}

    public create(
        controller: object,
        options: RpcControllerOptions
    ): RpcCoreHostController {
        return new RpcCoreHostController(controller, options, this.evaluator);
    }
}

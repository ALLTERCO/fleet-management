// Provider lookup for the app layer's boot and shutdown code.
import {Injectable} from '@nestjs/common';
import {ModuleRef} from '@nestjs/core';

import type {INestApplicationContext} from '@nestjs/common';

/** What the wiring needs of the Nest app: finding a provider anywhere in the module graph. */
export type AppLookup = Pick<INestApplicationContext, 'get'>;

/** The module graph as an AppLookup; a provider from any module, like `app.get` on the app. */
@Injectable()
export class ModuleLookup implements AppLookup {
    public constructor(private readonly moduleRef: ModuleRef) {}

    public readonly get = ((token: Parameters<ModuleRef['get']>[0]) =>
        this.moduleRef.get(token, {strict: false})) as AppLookup['get'];
}

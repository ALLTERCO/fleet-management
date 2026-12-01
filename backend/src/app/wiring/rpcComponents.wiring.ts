// Gives app the RPC component instances it registers with Commander: the Nest
// context's provider when the class is a Nest injectable, otherwise a new one.
// A plain class that declares constructor parameters is refused: `new` would
// leave its dependencies undefined or build a second instance beside the
// provider.

import {INJECTABLE_WATERMARK} from '@nestjs/common/constants';

import type {Type} from '@nestjs/common';
import type {AppLookup} from '../boot/appLookup';

// WHY: these classes are registered by the app boot today and their constructor
// parameters are all optional test overrides (`repoOverride?`, `opts?`), which
// TypeScript still counts in Function.length; production builds them bare.
// This list may only shrink: remove a class once it becomes a Nest injectable.
const OPTIONAL_OVERRIDE_ONLY: ReadonlySet<string> = new Set([]);

function isInjectable(cls: Type<unknown>): boolean {
    return Reflect.getMetadata(INJECTABLE_WATERMARK, cls) === true;
}

/** Returns a function that gives a component class's instance for registration. */
export function rpcComponentFrom(app: AppLookup) {
    return <T>(cls: Type<T>): T => {
        if (isInjectable(cls)) {
            return app.get(cls, {strict: false});
        }
        if (cls.length > 0 && !OPTIONAL_OVERRIDE_ONLY.has(cls.name)) {
            throw new Error(
                `${cls.name} declares constructor parameters but has no Nest marker: make it @Injectable() and provide it from its module`
            );
        }
        // WHY: scaffolding until the last component is a Nest injectable.
        return new cls();
    };
}

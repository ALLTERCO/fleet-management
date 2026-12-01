// Leaf holder for the installed runtime, so login-path modules can read it without importing the initializer.
import {Injectable} from '@nestjs/common';

import {readyAuthzRuntimeHandle} from '../ports/runtimeHandle.slot';

import type {AuthzCache} from '../../types/authz/cache';
import type {L1AuthzCache} from './l1-cache';
import type {ResolverDb} from './resolver';

export interface AuthzRuntime {
    cache: AuthzCache;
    db: ResolverDb;
    l1: L1AuthzCache;
    unsubscribeWsInvalidation: () => void;
}

/** What AuthzRuntimeHandle offers its takers. */
export interface AuthzRuntimeHandleContract
    extends Pick<
        AuthzRuntimeHandle,
        'tryGetAuthzRuntime' | 'setAuthzRuntime' | '__setAuthzRuntimeForTests'
    > {}

@Injectable()
export class AuthzRuntimeHandle implements AuthzRuntimeHandleContract {
    private instance: AuthzRuntime | null = null;

    tryGetAuthzRuntime(): AuthzRuntime | null {
        return this.instance;
    }

    setAuthzRuntime(rt: AuthzRuntime | null): void {
        this.instance = rt;
    }

    // Test-only: production code must never call this.
    __setAuthzRuntimeForTests(rt: AuthzRuntime | null): void {
        this.instance = rt;
    }
}

export function tryGetAuthzRuntime(): AuthzRuntime | null {
    return readyAuthzRuntimeHandle().tryGetAuthzRuntime();
}

export function setAuthzRuntime(rt: AuthzRuntime | null): void {
    readyAuthzRuntimeHandle().setAuthzRuntime(rt);
}

export function __setAuthzRuntimeForTests(rt: AuthzRuntime | null): void {
    readyAuthzRuntimeHandle().__setAuthzRuntimeForTests(rt);
}

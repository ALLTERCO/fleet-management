import {envBool} from './envReader';

// Leaf so lean modules can ask without pulling the config barrel into a cycle.
let rcDevMode = false;

/** Called once by the config barrel with the rc file's `dev-mode` value. */
export function setRcDevMode(value: boolean): void {
    rcDevMode = value;
}

// Explicit only: missing OIDC must not silently flip prod into local auth.
export function isDevMode(): boolean {
    return rcDevMode || envBool('FM_DEV_MODE', false);
}

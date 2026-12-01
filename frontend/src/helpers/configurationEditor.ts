const unsafeSegments = new Set(['__proto__', 'prototype', 'constructor']);

function safeSegments(path: string): string[] {
    const segments = path.split('.');
    if (segments.some((segment) => !segment || unsafeSegments.has(segment))) {
        throw new Error('Invalid configuration path');
    }
    return segments;
}

export function configurationValue(config: unknown, path: string): unknown {
    if (path.split('.').some((segment) => unsafeSegments.has(segment)))
        return undefined;
    return path.split('.').reduce<unknown>((value, segment) => {
        if (
            !value ||
            typeof value !== 'object' ||
            !Object.hasOwn(value, segment)
        )
            return undefined;
        return (value as Record<string, unknown>)[segment];
    }, config);
}

export function editConfigurationValue(
    config: Record<string, unknown>,
    edit: {path: string; value?: unknown; remove?: boolean}
): Record<string, unknown> {
    const segments = safeSegments(edit.path);
    const copy = {...config};
    const parents: Array<{parent: Record<string, unknown>; key: string}> = [];
    let target = copy;
    for (const segment of segments.slice(0, -1)) {
        const child = target[segment];
        target[segment] =
            child && typeof child === 'object' && !Array.isArray(child)
                ? {...child}
                : {};
        parents.push({parent: target, key: segment});
        target = target[segment] as Record<string, unknown>;
    }
    const key = segments[segments.length - 1];
    if (edit.remove) delete target[key];
    else target[key] = edit.value;
    if (edit.remove) {
        for (const {parent, key} of parents.reverse()) {
            const child = parent[key];
            if (
                child &&
                typeof child === 'object' &&
                Object.keys(child).length === 0
            )
                delete parent[key];
            else break;
        }
    }
    return copy;
}

export function configurationComponentKey(key: string): string {
    return key.split(':')[0].toLowerCase();
}

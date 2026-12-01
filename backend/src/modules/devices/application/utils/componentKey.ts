// A component key such as "switch:0" split into type and id. A leaf module, so
// the device and the message handler share it without importing each other.
const ENDS_WITH_NUMBER = /:\d+$/;

export function parseComponentKey(key: string): {type: string; id?: number} {
    const type = key.replace(ENDS_WITH_NUMBER, '');
    const id = Number.parseInt(key.replace(`${type}:`, ''), 10);

    return {
        type,
        ...(Number.isFinite(id) ? {id} : {})
    };
}

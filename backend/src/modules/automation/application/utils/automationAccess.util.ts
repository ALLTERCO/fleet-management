function segmentMatches(granted: string, required: string): boolean {
    return granted === '*' || granted === required;
}

/** `automation:*` covers `automation:update`. Segment counts must match. */
export function permissionMatches(granted: string, required: string): boolean {
    if (granted === '*' || granted === required) return true;

    const grantedSegments = granted.split(':');
    const requiredSegments = required.split(':');
    if (grantedSegments.length !== requiredSegments.length) return false;
    if (grantedSegments.length < 2) return false;

    return grantedSegments.every((segment, index) =>
        segmentMatches(segment, requiredSegments[index]!)
    );
}

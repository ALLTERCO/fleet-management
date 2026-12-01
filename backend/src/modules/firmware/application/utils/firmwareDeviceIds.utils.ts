/** The ids in first-seen order, without blanks or repeats. */
export function distinctShellyIDs(shellyIDs: readonly string[]): string[] {
    return Array.from(new Set(shellyIDs.filter(Boolean)));
}

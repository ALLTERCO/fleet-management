/** A tab is one automation. Everything else is wiring inside one. */
export function isFlowTab(record: {type?: unknown}): boolean {
    return record.type === 'tab';
}

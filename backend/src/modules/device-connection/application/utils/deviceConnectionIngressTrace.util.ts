/** "<id> <stage> +<ms>ms [detail]" — pure, so it's testable. */
export function traceLine(
    shellyID: string,
    stage: string,
    msSinceConnect: number,
    detail?: string
): string {
    const age = msSinceConnect >= 0 ? `+${msSinceConnect}ms` : '+unknown';
    return `${shellyID} ${stage} ${age}${detail ? ` ${detail}` : ''}`;
}

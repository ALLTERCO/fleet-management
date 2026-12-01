/** One static item of a dashboard template seed, as stored; order, size and mobile layout are filled in on read. */
export interface SeededItem {
    order?: number;
    size?: string;
    mobileLayout?: unknown;
    [k: string]: unknown;
}

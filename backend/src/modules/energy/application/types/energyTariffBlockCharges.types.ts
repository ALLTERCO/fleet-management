export interface BlockPriceIndex {
    /** Blended per-unit price for the bucket, surcharge included. */
    priceAt(bucket: Date | string): number | null;
}

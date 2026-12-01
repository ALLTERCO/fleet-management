/** A custom device's source binding for one time span, whose gaps count as the owner's. */
interface ExportGapGeneration {
    owner: number;
    device: number;
    channel: number;
    fromMs: number;
    toMs: number;
}

/** What marks export rows: the tags, source generations, tracked devices and untracked row devices. */
export interface ExportGapSpec {
    tags: readonly string[];
    generations: readonly ExportGapGeneration[];
    /** Devices with synced EM channels; only their gaps are known. */
    trackedDevices: readonly number[];
    /** Row devices with any untracked source; their cell is never "true". */
    untrackedOwners: readonly number[];
}

export interface ExportQueryParams {
    internalIds: readonly number[];
    from: Date;
    to: Date;
    tags: readonly string[];
    perDevice: boolean;
    bucket: string;
    /** Commodity filter (electricity/water/heat). Omitted → all. */
    commodity?: string;
    /** Electrical-source filter (ac_mains/…). Omitted → all. */
    electricalSource?: string;
    /** Physical internal id -> selected custom-device external id. */
    deviceAliases?: Readonly<Record<number, string>>;
    /** When given, each row gets a last "complete" column. */
    gaps?: ExportGapSpec;
}

export interface FormattedExportMetric {
    tags: readonly string[];
    columns: Record<string, string>;
    divisor: number;
    precision: number;
}

export interface FormattedExportColumn {
    tag: string;
    column: string;
    divisor: number;
    precision: number;
}

export interface GzipFileProgress {
    bytesWritten: number;
}

export interface GzipFileOptions {
    signal?: AbortSignal;
    onProgress?: (progress: GzipFileProgress) => void;
}

export interface Status {
    stored_from: Date | null;
    threshold: Date | null;
    complete_to: Date | null;
    version: string;
    log_rows: string;
}

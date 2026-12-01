export interface SaveMeterConnectionDbParams {
    /** null = create (upsert on the UNIQUE key), else update that edge. */
    id: number | null;
    org: string;
    meterId: number;
    fromNode: string;
    toNode: string;
    positiveDirection: string;
}

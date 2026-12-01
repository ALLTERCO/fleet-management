export interface RawIntensityEntry {
    datetime?: string;
    carbonIntensity?: number;
}

export interface RawIntensityResponse {
    history?: RawIntensityEntry[];
}

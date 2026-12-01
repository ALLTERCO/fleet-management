// Hourly grid carbon intensity, as the carbon providers return it.

export interface HourlyCarbonPoint {
    readonly hour: string;
    readonly gPerKWh: number;
}

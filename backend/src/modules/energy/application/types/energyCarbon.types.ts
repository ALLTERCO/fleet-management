export interface CarbonResult {
    readonly kgCO2: number;
    readonly equivalents: {
        readonly kmDriven: number;
        readonly treesYear: number;
    };
}

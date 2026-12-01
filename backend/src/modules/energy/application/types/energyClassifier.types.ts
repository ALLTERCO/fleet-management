import type {DomainSignals} from '../../public/types/energy.capture.types';
import type {EnergyDomain, EnergyTag} from './energyTypes';

type ClassifierSource = 'table' | 'native_registry' | 'bthome' | 'heuristic';

export interface ClassificationResult {
    tag: EnergyTag;
    domain: EnergyDomain;
    classifierSource: ClassifierSource;
    isDelta: boolean;
    phase: 'a' | 'b' | 'c' | 'z';
    // Overrides the channel derived from the componentKey suffix (voltmeter:0 to channel 2)
    channel?: number;
    // Multiplier from device unit to storage unit; 1 is pass-through, tier 3/4 may scale
    scale: number;
}

export interface ClassifyInput {
    componentKey: string;
    fieldName: string;
    // Present only for DOMAIN_DETECTION_COMPONENTS; absent → registry default.
    signals?: DomainSignals;
    acMinVoltage?: number;
}

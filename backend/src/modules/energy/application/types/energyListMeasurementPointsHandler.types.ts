import {type MeasurementPointSource} from '../../public/types/energy.measurementPoints.types';

// DeviceCollector in production; a fake map in tests
export type SnapshotLookup = (
    shellyID: string
) => MeasurementPointSource | undefined;

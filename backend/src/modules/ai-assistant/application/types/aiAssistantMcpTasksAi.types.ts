import type {operationEnvelope} from '../utils/aiAssistantOperationExecution.util';

/** A durable operation as tools return it (fm_write, fm_get_operation). */
export type OperationEnvelope = ReturnType<typeof operationEnvelope>;

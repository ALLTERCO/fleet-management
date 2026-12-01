// Session vs stateless differences only; fleetDocsMcp.ts maps revisions to eras

/** Thrown when a human must answer first; the core turns it into the interim result */
export class InputRequiredSignal extends Error {
    readonly result: {
        resultType: 'input_required';
        inputRequests: Record<string, unknown>;
        requestState: string;
    };

    constructor(inputRequests: Record<string, unknown>, requestState: string) {
        super('input required');
        this.name = 'InputRequiredSignal';
        this.result = {
            resultType: 'input_required',
            inputRequests,
            requestState
        };
    }
}

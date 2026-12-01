// Held bytes can reach pagesOut x answerMaxBytes (2.5 GiB at 512) because hold never blocks
export const INITIAL_RESERVE_BYTES = 256 * 1024;

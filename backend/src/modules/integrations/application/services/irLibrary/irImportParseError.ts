// Parsers are pure: text in, parsed codes and per-line skips out; a wrong-format file throws, never guessed.

/** The file is not parseable as any supported IR format. */
export class IrImportParseError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'IrImportParseError';
    }
}

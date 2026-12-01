// Where the in-process fallback ports that a module owns are listed; each module's provider lists its entries when Nest builds it.
import {Injectable} from '@nestjs/common';

/** What NullPortParts offers its takers. */
export interface NullPortPartsContract
    extends Pick<NullPortParts, 'register' | 'part' | 'inheritMissing'> {}

@Injectable()
export class NullPortParts implements NullPortPartsContract {
    private readonly entries = new Map<string, unknown>();

    /** Lists fallback ports or helpers by name. */
    register(entries: Record<string, unknown>): void {
        for (const [name, value] of Object.entries(entries))
            this.entries.set(name, value);
    }

    /** Takes the entries of an earlier set that this set does not list yet. */
    inheritMissing(earlier: NullPortParts): void {
        for (const [name, value] of earlier.entries) {
            if (!this.entries.has(name)) this.entries.set(name, value);
        }
    }

    /** One listed fallback port or helper; throws while its owner has not been built. */
    part<T>(name: string): T {
        if (!this.entries.has(name)) {
            throw new Error(`null_part_not_ready:${name}`);
        }
        return this.entries.get(name) as T;
    }
}

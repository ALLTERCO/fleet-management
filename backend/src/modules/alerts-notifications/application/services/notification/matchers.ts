import {Injectable} from '@nestjs/common';

import {envInt} from '../../../../../platform/config/envReader';
import {BoundedMap} from '../../../../../platform/shared/services/boundedMap';
import {readPositiveInteger} from '../../utils/notification/contactPoints';
import {
    readObject,
    readString,
    readStringArray
} from '../../utils/notification/rowReaders';

// ReDoS bounds: reject over-long pattern/value before .test().
const REGEX_MAX_PATTERN_LEN = envInt(
    'FM_MATCHER_REGEX_MAX_PATTERN_LEN',
    512,
    1
);
const REGEX_MAX_INPUT_LEN = envInt('FM_MATCHER_REGEX_MAX_INPUT_LEN', 1024, 1);

/** The places and groups a device sits in, resolved when the alert is routed. */
export interface ResourceMemberships {
    /** True for the device's own place, any place above it, or a group place. */
    inLocation(locationId: number): boolean;
    inGroup(groupId: number): boolean;
}

export interface MatchableResource {
    type: string;
    id: string;
    memberships?: ResourceMemberships;
}

// LRU cache of compiled patterns. Reused across alerts so the same rule
// pattern is not recompiled per match. null = invalid pattern (cached so
// we do not re-throw the SyntaxError on every retry).
const REGEX_CACHE_MAX = 200;

export function resourceSelectorsMatch(
    selectors: unknown[],
    resource?: MatchableResource
): boolean {
    if (selectors.length === 0) return true;
    if (!resource) return false;
    return selectors.some((selector) =>
        resourceSelectorMatches(selector, resource)
    );
}

// The one reading of a selector, shared by matching and by write checks.
export function readResourceSelector(selector: unknown): {
    type: string | null;
    id: string | null;
} {
    const record = readObject(selector);
    return {
        type: readString(record.type ?? record.resourceType),
        id: readString(record.id ?? record.resourceId)
    };
}

/** True when any selector names a place or group, which cover devices inside. */
export function selectorsNeedMemberships(selectors: unknown[]): boolean {
    return selectors.some((selector) => {
        const {type, id} = readResourceSelector(selector);
        return Boolean(id) && (type === 'location' || type === 'group');
    });
}

function resourceSelectorMatches(
    selector: unknown,
    resource: MatchableResource
): boolean {
    const {type, id} = readResourceSelector(selector);
    if (id && type && resourceInside(type, id, resource.memberships)) {
        return true;
    }
    if (type && type !== resource.type) return false;
    if (id && id !== resource.id) return false;
    return Boolean(type || id);
}

// A place or group selector also covers the devices inside it.
function resourceInside(
    type: string,
    id: string,
    memberships: ResourceMemberships | undefined
): boolean {
    if (!memberships || (type !== 'location' && type !== 'group')) {
        return false;
    }
    const numericId = readPositiveInteger(id);
    if (numericId === null) return false;
    return type === 'location'
        ? memberships.inLocation(numericId)
        : memberships.inGroup(numericId);
}

function readExpectedValue(record: Record<string, unknown>): string {
    return readString(record.value ?? record.expected) ?? '';
}

function readExpectedValues(record: Record<string, unknown>): string[] {
    const value = record.values ?? record.value;
    return readStringArray(value);
}

function tryCompile(pattern: string): RegExp | null {
    if (pattern.length > REGEX_MAX_PATTERN_LEN) return null;
    try {
        return new RegExp(pattern);
    } catch {
        return null;
    }
}

/** What Matchers offers its takers. */
export interface MatchersContract
    extends Pick<Matchers, 'labelMatchersMatch' | 'resetRegexCacheForTests'> {}

@Injectable()
export class Matchers implements MatchersContract {
    private readonly compiledRegexCache = new BoundedMap<string, RegExp | null>(
        {
            maxSize: REGEX_CACHE_MAX
        }
    );

    labelMatchersMatch(
        matchers: unknown[],
        labels: Record<string, string>
    ): boolean {
        return matchers.every((matcher) =>
            this.labelMatcherMatches(matcher, labels)
        );
    }

    private labelMatcherMatches(
        matcher: unknown,
        labels: Record<string, string>
    ): boolean {
        const record = readObject(matcher);
        const label = readString(record.label ?? record.key ?? record.name);
        if (!label) return false;
        const actual = labels[label] ?? '';
        const operator = readString(record.operator) ?? '=';
        if (operator === '=') return actual === readExpectedValue(record);
        if (operator === '!=') return actual !== readExpectedValue(record);
        if (operator === 'in')
            return readExpectedValues(record).includes(actual);
        if (operator === 'not_in') {
            return !readExpectedValues(record).includes(actual);
        }
        if (operator === '=~') {
            return this.regexMatches(readExpectedValue(record), actual);
        }
        if (operator === '!~') {
            return !this.regexMatches(readExpectedValue(record), actual);
        }
        return false;
    }

    private regexMatches(pattern: string, value: string): boolean {
        // Cap input — the backtracking multiplier.
        if (value.length > REGEX_MAX_INPUT_LEN) return false;
        const compiled = this.compileOrLookup(pattern);
        return compiled === null ? false : compiled.test(value);
    }

    private compileOrLookup(pattern: string): RegExp | null {
        const cached = this.compiledRegexCache.get(pattern);
        if (cached !== undefined) return cached;
        const compiled = tryCompile(pattern);
        this.compiledRegexCache.set(pattern, compiled);
        return compiled;
    }

    /** Test-only: clears the compiled-regex LRU between cases. */
    resetRegexCacheForTests(): void {
        this.compiledRegexCache.clear();
    }
}

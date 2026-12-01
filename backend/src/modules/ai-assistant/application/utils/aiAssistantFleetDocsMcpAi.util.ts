import {countOccurrences} from './aiAssistantFleetDocsMcp.util';

// Returns null when a term is missing: matching is AND
export function scoreDocument(
    haystack: string,
    phrase: string,
    terms: string[],
    idf: ReadonlyMap<string, number>
): {score: number; anchor: number} | null {
    let score = 0;
    let anchor = -1;
    let rarest = Number.POSITIVE_INFINITY;
    // Normalize by length so a term in a huge JSON does not outrank the page explaining it
    const length = Math.max(haystack.length, 1);
    for (const term of terms) {
        const count = countOccurrences(haystack, term);
        if (count === 0) return null;
        const density = count / Math.sqrt(length);
        score += density * (idf.get(term) ?? 1);
        // Anchor the snippet on the most specific term
        if (count < rarest) {
            rarest = count;
            anchor = haystack.indexOf(term);
        }
    }
    // An exact phrase hit is what the caller literally asked for; rank it top.
    const phraseAt = terms.length > 1 ? haystack.indexOf(phrase) : -1;
    if (phraseAt !== -1) {
        score += 1000;
        anchor = phraseAt;
    }
    return {score, anchor};
}

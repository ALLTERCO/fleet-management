// Escapes for device-controlled text placed in chat markup. Applied at the
// adapter, after rendering, so email, UI and logs keep the raw text.

/** Slack mrkdwn: only & < > are control characters; mentions and links need `<`. */
export function escapeSlackText(text: string): string {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

const ZERO_WIDTH_SPACE = '​';

// Microsoft documents no escape syntax for Teams card markdown (cards-format
// page, Adaptive Card TextBlock: bold, italic, lists, links), so a backslash
// escape would be a guess. Break the two constructs that matter instead: link
// syntax `](` and the `{{` text functions. Names with `_` or `*` stay as typed.
export function escapeTeamsMarkdown(text: string): string {
    return text
        .replace(/\]\(/g, `]${ZERO_WIDTH_SPACE}(`)
        .replace(/\{\{/g, `{${ZERO_WIDTH_SPACE}{`);
}

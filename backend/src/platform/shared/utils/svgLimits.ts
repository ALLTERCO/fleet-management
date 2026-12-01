// Per-type input caps; each caller passes the cap of its own upload type. The
// default is the largest type (media), so an unlisted caller is still bounded.
export const SVG_MAX_BYTES = {
    floorPlan: 5 * 1024 * 1024,
    visualAsset: 1024 * 1024,
    branding: 1024 * 1024,
    media: 10 * 1024 * 1024
} as const;

export const SVG_REJECT_TOO_LARGE = 'svg_too_large';

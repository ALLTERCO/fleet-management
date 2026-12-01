export const SCALE_BIG = 1_000_000_000_000n;

// The whole part must stay an exact integer; the fraction is scaled on its own.
export const MAX_ROW_AMOUNT = Number.MAX_SAFE_INTEGER;

// 1e-12 of a unit, the old float tolerance, is one integer step under rule R.
export const TOLERANCE = 1n;

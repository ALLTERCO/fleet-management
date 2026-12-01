import type {TariffBlockSpec, TariffBlockStepSpec} from '@contracts/tariff';

/** Lower and upper bound of one block, in the billed unit. */
function blockBounds(
    steps: readonly TariffBlockStepSpec[],
    index: number
): {from: number; to: number} {
    const from =
        index === 0 ? 0 : (steps[index - 1].upTo ?? Number.POSITIVE_INFINITY);
    return {from, to: steps[index].upTo ?? Number.POSITIVE_INFINITY};
}

/** Charge for units, each part priced at its own block; progressive, never retroactive */
export function steppedCharge(
    units: number,
    steps: readonly TariffBlockStepSpec[]
): number {
    if (!(units > 0) || steps.length === 0) return 0;
    let remaining = units;
    let charge = 0;
    for (let index = 0; index < steps.length && remaining > 0; index++) {
        const {from, to} = blockBounds(steps, index);
        const inThisBlock = Math.min(remaining, to - from);
        if (inThisBlock <= 0) continue;
        charge += inThisBlock * steps[index].rate;
        remaining -= inThisBlock;
    }
    return charge;
}

/** Index of the block the NEXT unit falls in — the rate a saved unit is worth. */
function activeBlockIndex(
    units: number,
    steps: readonly TariffBlockStepSpec[]
): number {
    const used = Math.max(0, units);
    for (let index = 0; index < steps.length; index++) {
        if (used < blockBounds(steps, index).to) return index;
    }
    return steps.length - 1;
}

/** Next-unit cost with surcharge after units used; also the worth of a saved unit */
export function marginalUnitPrice(
    units: number,
    blocks: TariffBlockSpec
): number {
    if (blocks.steps.length === 0) return blocks.surcharge;
    return (
        blocks.steps[activeBlockIndex(units, blocks.steps)].rate +
        blocks.surcharge
    );
}

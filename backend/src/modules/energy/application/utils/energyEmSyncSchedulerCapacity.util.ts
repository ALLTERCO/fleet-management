/** Keep-pace floor may pass brake and reserve up to hard max: lost history beats slow live */
export function keepPaceFloorCapacity(input: {
    max: number;
    slotLimit: number;
    reservedCatchupSlots: number;
    // Budget / reserve: small pages give hundreds of places so slots bind; big pages bring this cap back.
    pagePlaces: number;
    catchupSharePct: number;
}): number {
    const livePlaces = Math.max(
        1,
        Math.ceil((input.pagePlaces * input.catchupSharePct) / 100)
    );
    return Math.max(
        0,
        Math.min(
            input.max -
                Math.max(0, input.slotLimit - input.reservedCatchupSlots),
            input.pagePlaces - livePlaces
        )
    );
}

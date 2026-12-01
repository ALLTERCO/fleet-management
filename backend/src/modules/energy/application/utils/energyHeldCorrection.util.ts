import type {HeldCorrectionDbCaller} from '../types/energyHeldCorrection.types';

export async function applyHeldCorrectionWindow(
    callDb: HeldCorrectionDbCaller,
    days: number
): Promise<void> {
    await callDb('device_em.fn_configure_held_correction', {
        p_window: `${days} days`
    });
}

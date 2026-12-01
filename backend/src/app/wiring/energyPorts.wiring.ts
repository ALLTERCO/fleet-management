// Fills energy's function ports with the upper modules' code; app calls it
// once, as Nest starts building the context.
import {
    setEnergyReportCompleteness,
    setEnergyReportSettings
} from '../../modules/energy/energy.module';
import {ReportsFacade} from '../../modules/reports/public/facade/reports.facade';
import {EnergyReportCompletenessAdapter} from '../adapters/energyReportCompleteness.adapter';
import {EnergyReportSettingsAdapter} from '../adapters/energyReportSettings.adapter';

import type {AppLookup} from '../boot/appLookup';

/**
 * Fills energy's ports; call once, before boot steps run. Facades come from
 * the context when first used. Returns the same context, which also records
 * the built app for the ports whose members are sync.
 */
export function wireEnergyPorts(
    context: Promise<AppLookup>
): Promise<AppLookup> {
    const built: {app?: AppLookup} = {};
    setEnergyReportSettings(
        new EnergyReportSettingsAdapter(async () =>
            (await context).get(ReportsFacade)
        )
    );
    setEnergyReportCompleteness(
        new EnergyReportCompletenessAdapter(() => {
            if (!built.app) {
                throw new Error(
                    'Energy report completeness port is used before the app context is built'
                );
            }
            return built.app.get(ReportsFacade);
        })
    );
    return context.then((app) => {
        built.app = app;
        return app;
    });
}

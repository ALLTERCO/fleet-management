// What boot checks and arms before Nest runs any module hook.

import {assertIngressTokenPepperConfigured} from '../../modules/device-connection/application/services/deviceIngress/tokenHash';
import {DeploymentChecks} from '../../modules/identity-access/application/services/identity/deploymentChecks';
import {identityAccess} from '../../modules/identity-access/public/facade/identityAccess.facade';
import {envInt} from '../../platform/config/envReader';
import {deviceIngressTransportSettingIgnored} from '../../platform/config/tuning';
import * as Observability from '../../platform/observability/Observability';
import {
    configureLogging,
    getLogger
} from '../../platform/shared/services/logging/logger';
import {ProcessErrorHandlers} from '../../platform/shared/services/processErrorHandlers';
import {
    configRc,
    exitOnFatalErrors,
    logBootConfig,
    logDevModeBannerIfActive,
    mcpOAuthClientLevels,
    tuning,
    warnIfInsecureProduction,
    wipeComponentsIfRequested
} from '../wiring/config.wiring';
import {assertProxyTrustConfigured} from '../wiring/webPlatform.wiring';

// Signal → POSIX exit code (128 + signal number). Nest's shutdown hooks stop
// the process; this keeps the code the orchestrator saw before Nest.
const SIGNAL_EXIT_CODE: Readonly<Record<string, number>> = {
    SIGINT: 130,
    SIGTERM: 143,
    SIGHUP: 129,
    SIGABRT: 134
};

// Bounded boot; envInt rejects garbage so setTimeout doesn't get NaN.
const BOOT_TIMEOUT_MS = envInt('FM_BOOT_TIMEOUT_MS', 180_000, 1_000);

/**
 * The steps that ran before Nest in the old entry file: logging, the process error
 * handlers, the exit code of a stop signal, the boot timeout and the
 * fail-fast configuration checks. Built by a factory provider, which Nest
 * runs while it builds the providers, before any module hook (Postgres
 * connects in one).
 */
export class BootGuard {
    private readonly logger = getLogger();
    private bootTimeout: NodeJS.Timeout | undefined;

    /** Runs every pre-Nest step in order and returns the guard. */
    public static arm(): BootGuard {
        const guard = new BootGuard();
        configureLogging(configRc.logger);
        guard.installProcessErrorHandlers();
        guard.recordSignalExitCodes();
        guard.armBootTimeout();
        guard.checkConfiguration();
        return guard;
    }

    /** Boot reached its end; the timeout no longer applies. */
    public bootCompleted(): void {
        clearTimeout(this.bootTimeout);
    }

    private installProcessErrorHandlers(): void {
        const handlers = new ProcessErrorHandlers();
        process.on('unhandledRejection', (reason, promise) =>
            handlers.handleUnhandledRejection(reason, promise)
        );
        process.on(
            'uncaughtException',
            handlers.makeUncaughtExceptionHandler(() => {
                if (exitOnFatalErrors()) this.stopWithFailure();
            })
        );
    }

    // A fatal error stops the process through the same signal path as an
    // orchestrator stop, so the shutdown hooks run once; before Nest listens
    // for signals nothing is running that needs them.
    private stopWithFailure(): void {
        process.exitCode = 1;
        if (process.listenerCount('SIGTERM') > 1) {
            process.kill(process.pid, 'SIGTERM');
            return;
        }
        process.exit(1);
    }

    private recordSignalExitCodes(): void {
        for (const [signal, code] of Object.entries(SIGNAL_EXIT_CODE)) {
            process.on(signal, () => {
                process.exitCode ??= code;
                // Nest's shutdown hooks are not listening yet: nothing to stop in order.
                if (process.listenerCount(signal) === 1) process.exit(code);
            });
        }
    }

    private armBootTimeout(): void {
        this.bootTimeout = setTimeout(() => {
            this.logger.fatal(
                `Boot did not complete within ${BOOT_TIMEOUT_MS}ms — exiting so the orchestrator can restart.`
            );
            process.exit(1);
        }, BOOT_TIMEOUT_MS);
        this.bootTimeout.unref();
    }

    private checkConfiguration(): void {
        this.logger.debug(
            'Boot config loaded (see startup log for redacted details)'
        );
        console.time('boot');
        // Hoisted from config module-load so test imports stay side-effect-free.
        logBootConfig();
        wipeComponentsIfRequested();
        logDevModeBannerIfActive();
        warnIfInsecureProduction();
        // Fail fast on invalid FM_GROUP_POLICY_* env values.
        identityAccess.assertGroupPolicyEnv();
        // Fail fast on a malformed FM_MCP_OAUTH_CLIENT_IDS.
        mcpOAuthClientLevels();
        // Built by hand: this runs before Nest builds the provider.
        const deploymentChecks = new DeploymentChecks();
        deploymentChecks.assertSaasZitadelOrganizationsConfigured();
        deploymentChecks.assertDevModeAllowed();
        if (Observability.startTracing()) {
            this.logger.info(
                'OpenTelemetry tracing on: MCP requests export spans'
            );
        }
        assertIngressTokenPepperConfigured();
        assertProxyTrustConfigured(tuning.deviceIngress);
        if (deviceIngressTransportSettingIgnored()) {
            this.logger.warn(
                'FM_DEVICE_INGRESS_SHELLY_WS_TRANSPORT is set but ignored: the transport is observed per socket now'
            );
        }
    }
}

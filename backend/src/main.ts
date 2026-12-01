// Starts Fleet Manager: builds the Nest app and listens. The boot work lives in
// the providers' lifecycle hooks (src/app/boot).
import './polyfills';
import 'dotenv/config';

import {NestFactory} from '@nestjs/core';

import {AppModule} from './app/app.module';
import {LegacyExpressAdapter} from './app/boot/legacyExpressAdapter';
import {WebServer} from './app/wiring/web.wiring';
import {getLogger} from './platform/shared/services/logging/logger';

async function main(): Promise<void> {
    const app = await NestFactory.create(
        AppModule.register(),
        new LegacyExpressAdapter(),
        {
            logger: ['error', 'warn'],
            // A wiring error fails boot through the catch below, not process.exit.
            abortOnError: false,
            // The web server parses bodies per route, as before.
            bodyParser: false,
            return503OnClosing: false
        }
    );
    // The four signals the process always stopped on; Nest's default list adds ones Node uses itself (SIGUSR1).
    app.enableShutdownHooks(['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGABRT']);
    try {
        // Runs every module's start hooks, then the boot work in AppStartup.
        await app.init();
        const {httpPort} = app.get(WebServer);
        if (httpPort > -1) await app.listen(httpPort);
    } catch (err) {
        getLogger().fatal('Boot failed:', err);
        // Closing runs the shutdown hooks, so the DB pool, audit drainer and
        // socket state flush cleanly; the last hook exits the process.
        process.exitCode = 1;
        await app.close();
    }
}

main().catch((err: unknown) => {
    getLogger().fatal('Boot failed:', err);
    process.exit(1);
});

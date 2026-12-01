// Nest's express adapter for an app whose other routes are not controllers yet.
import {ExpressAdapter} from '@nestjs/platform-express';
import express from 'express';

import type {RequestMethod} from '@nestjs/common';

/**
 * Express under Nest. The web routes still mount on the express instance in
 * the web server's own order, after Nest's router hooks have run, so Nest's
 * not-found and error handlers (appended when the router hooks run) would
 * answer every request before the routes see it. Both stay off until the
 * last route is a controller; the web server's error middleware and
 * express's own 404 answer as before.
 *
 * The controllers' routes and their Nest middleware register when Nest
 * initialises, before the web server has mounted its edge, security headers,
 * counting, access log, cookies and user. They go into `controllerRoutes`
 * instead of the app; the route list mounts that router in its place in the
 * web server's chain, so a controller sees the same request as a legacy route.
 */
export class LegacyExpressAdapter extends ExpressAdapter {
    public readonly controllerRoutes: express.Router = express.Router();

    public override setNotFoundHandler(): void {}

    public override setErrorHandler(): void {}

    public override get(...args: unknown[]): unknown {
        return this.controllerRoutes.get(...(args as [string]));
    }

    public override post(...args: unknown[]): unknown {
        return this.controllerRoutes.post(...(args as [string]));
    }

    public override put(...args: unknown[]): unknown {
        return this.controllerRoutes.put(...(args as [string]));
    }

    public override delete(...args: unknown[]): unknown {
        return this.controllerRoutes.delete(...(args as [string]));
    }

    public override patch(...args: unknown[]): unknown {
        return this.controllerRoutes.patch(...(args as [string]));
    }

    public override all(...args: unknown[]): unknown {
        return this.controllerRoutes.all(...(args as [string]));
    }

    public override options(...args: unknown[]): unknown {
        return this.controllerRoutes.options(...(args as [string]));
    }

    public override head(...args: unknown[]): unknown {
        return this.controllerRoutes.head(...(args as [string]));
    }

    public override search(...args: unknown[]): unknown {
        return this.controllerRoutes.search(...(args as [string]));
    }

    // Nest's own factory (path conversion, exact paths) on the controller router instead of the app.
    public override createMiddlewareFactory(
        requestMethod: RequestMethod
    ): ReturnType<ExpressAdapter['createMiddlewareFactory']> {
        const register = super.createMiddlewareFactory(requestMethod);
        return (path, callback) => {
            const app = this.instance as unknown;
            this.instance = this.controllerRoutes;
            try {
                return register(path, callback);
            } finally {
                this.instance = app;
            }
        };
    }
}

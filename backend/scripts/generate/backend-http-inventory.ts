/**
 * Backend HTTP inventory generator (Phase 0a).
 *
 * Walks every backend source file, finds calls of the form
 *   `<target>.<verb>(path, ...middlewareAndHandler)`
 * where verb is one of the Express routing verbs (get/post/put/patch/delete/use/all),
 * and records the route with its middleware chain + mount prefix.
 *
 * Mount prefixes are resolved by following `app.use('/prefix', subRouter)` calls
 * and matching them against the module that exports the sub-router.
 *
 * A Nest `@Controller('prefix')` class adds one route per `@Get/@Post/...('path')`
 * method; its middleware chain is what its module's `configure(consumer)` applies
 * with `consumer.apply(...).forRoutes(ThisController)`.
 *
 * Output: docs/generated/backend-http-inventory.{json,md}
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import ts from 'typescript';

import {
    BACKEND_SRC,
    commonFolder,
    getBackendProgram,
    getBackendSourceFiles,
    lineOf,
    mdEscape,
    nodeText,
    provenanceHeader,
    REPO_ROOT,
    readStringArg,
    relPath,
    writeOutputs
} from './_shared.js';

const VERBS = new Set(['get', 'post', 'put', 'patch', 'delete', 'all', 'use']);
const CONTROLLER_VERBS = new Set([
    'Get',
    'Post',
    'Put',
    'Patch',
    'Delete',
    'All',
    'Options',
    'Head'
]);

export interface HttpRoute {
    method: string;
    path: string;
    middleware: string[];
    sourceFile: string;
    sourceLine: number;
    mount?: string;
    authModel:
        | 'isLoggedIn'
        | 'requiresAdmin'
        | 'requiresPlatformAdmin'
        | 'requiresServerHealth'
        | 'requiresPermission'
        | 'requiresAuditView'
        | 'requiresObservabilityAuth'
        | 'device-gui-session'
        | 'node-red-editor-session'
        | 'mcp-credential'
        | 'route-permission'
        | 'public'
        | 'unknown';
}

export interface HttpInventory {
    generator: 'backend-http-inventory';
    version: 1;
    totals: {
        routes: number;
        mounts: number;
        byAuthModel: Record<string, number>;
    };
    mounts: Array<{
        prefix: string;
        sourceFile: string;
        sourceLine: number;
        middleware?: string[];
    }>;
    routes: HttpRoute[];
}

/** Read first argument expression (path string, or a const holding one) */
function routePath(
    args: readonly ts.Expression[],
    source: ts.SourceFile
): string | undefined {
    if (args.length === 0) return undefined;
    const [first] = args;
    if (!ts.isIdentifier(first)) return readStringArg(first);
    for (const statement of source.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const decl of statement.declarationList.declarations) {
            if (ts.isIdentifier(decl.name) && decl.name.text === first.text) {
                return readStringArg(decl.initializer);
            }
        }
    }
    return undefined;
}

/** Render middleware chain between path and the final handler */
function middlewareOf(
    args: readonly ts.Expression[],
    source: ts.SourceFile
): string[] {
    if (args.length < 2) return [];
    // Everything between the path (arg 0) and the terminal handler (last arg).
    // If only path + handler → empty middleware.
    const between = args.slice(1, args.length - 1);
    return between.map((a) =>
        nodeText(a, source).replace(/\s+/g, ' ').slice(0, 60)
    );
}

// The repo file and export a router (or router factory) named `name` is
// imported from.
function importedModuleOf(
    source: ts.SourceFile,
    name: string
): {file: string; exported: string} | undefined {
    for (const statement of source.statements) {
        if (
            !ts.isImportDeclaration(statement) ||
            !ts.isStringLiteral(statement.moduleSpecifier)
        ) {
            continue;
        }
        const clause = statement.importClause;
        const bindings = clause?.namedBindings;
        const named =
            bindings && ts.isNamedImports(bindings)
                ? bindings.elements.find(
                      (element) => element.name.text === name
                  )
                : undefined;
        const isDefault = clause?.name?.text === name;
        if (!isDefault && !named) continue;
        const file = moduleFile(
            source.fileName,
            statement.moduleSpecifier.text
        );
        if (!file) return undefined;
        const exported = isDefault
            ? 'default'
            : (named?.propertyName ?? named?.name)?.text;
        return exported ? followReExport(file, exported) : undefined;
    }
    return undefined;
}

// The source file a relative import specifier points at.
function moduleFile(fromFile: string, spec: string): string | undefined {
    if (!spec.startsWith('.')) return undefined;
    const base = path.resolve(path.dirname(fromFile), spec);
    return [`${base}.ts`, path.join(base, 'index.ts')].find((f) =>
        fs.existsSync(f)
    );
}

// A name a module entry only re-exports (`export {x} from './y'`) lives in the file that defines it.
function followReExport(
    file: string,
    exported: string
): {file: string; exported: string} {
    const source = getBackendProgram().getSourceFile(file);
    for (const statement of source?.statements ?? []) {
        if (
            !ts.isExportDeclaration(statement) ||
            !statement.moduleSpecifier ||
            !ts.isStringLiteral(statement.moduleSpecifier) ||
            !statement.exportClause ||
            !ts.isNamedExports(statement.exportClause)
        )
            continue;
        const element = statement.exportClause.elements.find(
            (e) => e.name.text === exported
        );
        const next =
            element && moduleFile(file, statement.moduleSpecifier.text);
        if (next)
            return followReExport(
                next,
                (element.propertyName ?? element.name).text
            );
    }
    return {file: relPath(file), exported};
}

// The local variable a module exports under `exported`.
function exportedLocalName(source: ts.SourceFile, exported: string): string {
    if (exported !== 'default') return namedExportLocal(source, exported);
    for (const statement of source.statements) {
        if (
            ts.isExportAssignment(statement) &&
            ts.isIdentifier(statement.expression)
        ) {
            return statement.expression.text;
        }
    }
    return exported;
}

// `export const <exported> = <local>` names the router variable its routes use.
function namedExportLocal(source: ts.SourceFile, exported: string): string {
    for (const statement of source.statements) {
        if (!ts.isVariableStatement(statement)) continue;
        for (const decl of statement.declarationList.declarations) {
            if (
                ts.isIdentifier(decl.name) &&
                decl.name.text === exported &&
                decl.initializer &&
                ts.isIdentifier(decl.initializer)
            )
                return decl.initializer.text;
        }
    }
    return exported;
}

// The router mounted by app.use(prefix, ...middleware, router | buildRouter()).
function mountedRouterName(arg: ts.Expression): string | undefined {
    if (ts.isIdentifier(arg)) return arg.text;
    if (ts.isCallExpression(arg) && ts.isIdentifier(arg.expression)) {
        return arg.expression.text;
    }
    return undefined;
}

// The route class mounted by app.use(prefix, ...middleware,
// this.<field>.router | this.<field>.<method>()): the type of the enclosing
// class's constructor parameter named <field>.
function injectedRouteClassName(
    arg: ts.Expression,
    source: ts.SourceFile
): string | undefined {
    const access = ts.isCallExpression(arg) ? arg.expression : arg;
    if (
        !ts.isPropertyAccessExpression(access) ||
        !ts.isPropertyAccessExpression(access.expression) ||
        access.expression.expression.kind !== ts.SyntaxKind.ThisKeyword
    ) {
        return undefined;
    }
    if (!ts.isCallExpression(arg) && access.name.text !== 'router') {
        return undefined;
    }
    const field = access.expression.name.text;
    // By position: the program's files carry no parent links.
    const owner = source.statements.find(
        (s): s is ts.ClassDeclaration =>
            ts.isClassDeclaration(s) && s.pos <= arg.pos && arg.end <= s.end
    );
    const ctor = owner?.members.find(ts.isConstructorDeclaration);
    const parameter = ctor?.parameters.find(
        (p) => ts.isIdentifier(p.name) && p.name.text === field
    );
    const type = parameter?.type;
    return type &&
        ts.isTypeReferenceNode(type) &&
        ts.isIdentifier(type.typeName)
        ? type.typeName.text
        : undefined;
}

// A function that declares it returns a request handler is middleware, not a router factory.
function returnsRequestHandler(file: string, exported: string): boolean {
    const source = getBackendProgram().getSourceFile(
        path.join(REPO_ROOT, file)
    );
    const declaration = source?.statements.find(
        (s): s is ts.FunctionDeclaration =>
            ts.isFunctionDeclaration(s) && s.name?.text === exported
    );
    return /RequestHandler$/.test(declaration?.type?.getText(source) ?? '');
}

function isAuthNeutralMiddleware(middleware: string): boolean {
    return (
        middleware.startsWith('httpRouteLimit(') ||
        middleware.startsWith('enforceRateLimit(') ||
        middleware.startsWith('express.json(') ||
        /\.single\(/.test(middleware)
    );
}

function authModelFromMiddleware(chain: string[]): HttpRoute['authModel'] {
    const authChain = chain.filter((middleware) => {
        return !isAuthNeutralMiddleware(middleware);
    });
    const joined = authChain.join(' ');
    // Tightest gate wins. Order: super_admin > permission > admin >
    // audit-view > logged-in > route-permission > public.
    if (joined.includes('requiresPlatformAdmin'))
        return 'requiresPlatformAdmin';
    if (
        joined.includes('requiresPermission(') ||
        joined.includes('requiresAnyPermission(')
    )
        return 'requiresPermission';
    if (joined.includes('requiresServerHealth')) return 'requiresServerHealth';
    if (joined.includes('requiresAdmin')) return 'requiresAdmin';
    if (joined.includes('requiresAuditView')) return 'requiresAuditView';
    if (joined.includes('requireObsAuth')) return 'requiresObservabilityAuth';
    if (joined.includes('requireDeviceGuiSession')) return 'device-gui-session';
    // Bearer header with a credential issued for MCP; sessions are refused.
    if (joined.includes('requireMcpBearer')) return 'mcp-credential';
    // Bearer login, or the Node-RED editor session cookie on its own paths.
    if (joined.includes('authenticateNodeRedRequest'))
        return 'node-red-editor-session';
    // rpcBodyAuth wraps isLoggedIn with a DEV_MODE bypass for the auth
    // bootstrap methods — classify it alongside isLoggedIn.
    if (joined.includes('isLoggedIn') || joined.includes('rpcBodyAuth'))
        return 'isLoggedIn';
    if (
        joined.includes('hasApiPermission') ||
        joined.includes('requireDeletionReceiptIdentity') ||
        joined.includes('validateDeviceAccess')
    )
        return 'route-permission';
    return authChain.length === 0 ? 'public' : 'unknown';
}

// The middleware each controller class runs behind: every
// `consumer.apply(a, b).forRoutes(Controller)` in the module files.
function controllerMiddleware(program: ts.Program): Map<string, string[]> {
    const byController = new Map<string, string[]>();
    for (const sf of getBackendSourceFiles(program)) {
        if (!sf.fileName.endsWith('.module.ts')) continue;
        const visit = (node: ts.Node): void => {
            if (
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                node.expression.name.text === 'forRoutes' &&
                ts.isCallExpression(node.expression.expression) &&
                ts.isPropertyAccessExpression(
                    node.expression.expression.expression
                ) &&
                node.expression.expression.expression.name.text === 'apply'
            ) {
                const chain = node.expression.expression.arguments.map((a) =>
                    nodeText(a, sf).replace(/\s+/g, ' ').slice(0, 60)
                );
                for (const target of node.arguments) {
                    if (ts.isIdentifier(target))
                        byController.set(target.text, chain);
                }
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(sf, visit);
    }
    return byController;
}

// The first string argument of a decorator call, or '' for none.
function decoratorPath(decorator: ts.Decorator): string | undefined {
    const call = decorator.expression;
    if (!ts.isCallExpression(call)) return undefined;
    return call.arguments.length === 0 ? '' : readStringArg(call.arguments[0]);
}

function decoratorName(decorator: ts.Decorator): string | undefined {
    const call = decorator.expression;
    return ts.isCallExpression(call) && ts.isIdentifier(call.expression)
        ? call.expression.text
        : undefined;
}

// The routes of the Nest controller classes in one file.
function controllerRoutesOf(
    source: ts.SourceFile,
    sourceFile: string,
    middlewareOf: Map<string, string[]>
): HttpRoute[] {
    const routes: HttpRoute[] = [];
    for (const statement of source.statements) {
        if (!ts.isClassDeclaration(statement) || !statement.name) continue;
        const prefix = ts
            .getDecorators(statement)
            ?.find((d) => decoratorName(d) === 'Controller');
        if (!prefix) continue;
        const base = decoratorPath(prefix) ?? '';
        const chain = middlewareOf.get(statement.name.text) ?? [];
        for (const member of statement.members) {
            if (!ts.isMethodDeclaration(member)) continue;
            for (const decorator of ts.getDecorators(member) ?? []) {
                const name = decoratorName(decorator);
                if (!name || !CONTROLLER_VERBS.has(name)) continue;
                const sub = decoratorPath(decorator) ?? '';
                routes.push({
                    method: name.toUpperCase(),
                    path: `/${[base, sub]
                        .map((part) => part.replace(/^\/+|\/+$/g, ''))
                        .filter(Boolean)
                        .join('/')}`,
                    middleware: chain,
                    sourceFile,
                    sourceLine: lineOf(decorator, source),
                    authModel: authModelFromMiddleware(chain)
                });
            }
        }
    }
    return routes;
}

export function generate(): HttpInventory {
    const program = getBackendProgram();
    // Any web folder under src/ (the platform server and module routes), module
    // controllers, and the app's wiring files (its ordered web route list).
    const sources = getBackendSourceFiles(program).filter((sf) => {
        const segments = path
            .relative(BACKEND_SRC, sf.fileName)
            .split(path.sep);
        const folders = segments.slice(0, -1);
        return (
            sf.fileName.endsWith('.controller.ts') ||
            folders.includes('web') ||
            (folders.join('/') === 'app/wiring' &&
                sf.fileName.endsWith('.wiring.ts'))
        );
    });

    const routes: HttpRoute[] = [];
    const mounts: HttpInventory['mounts'] = [];
    // Read from the app.use calls themselves, so a new router file cannot be
    // missed the way a hand-kept list was.
    const routerMounts = new Map<
        string,
        Array<{
            prefix: string;
            middleware: string[];
            // The router variable, or undefined for a factory's whole file.
            routerName: string | undefined;
        }>
    >();
    const routerNames = new Map<HttpRoute, string>();
    const sourceByFile = new Map(
        sources.map((sf) => [relPath(sf.fileName), sf])
    );

    const moduleMiddleware = controllerMiddleware(program);
    for (const source of sources) {
        const sourceFile = relPath(source.fileName);
        routes.push(
            ...controllerRoutesOf(source, sourceFile, moduleMiddleware)
        );
        const visit = (node: ts.Node): void => {
            if (
                ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression)
            ) {
                const verb = node.expression.name.text;
                if (!VERBS.has(verb)) {
                    ts.forEachChild(node, visit);
                    return;
                }
                const targetExpr = node.expression.expression;
                const targetText = ts.isIdentifier(targetExpr)
                    ? targetExpr.text
                    : nodeText(targetExpr, source);

                // Only consider `app.*` and `router.*` and common sub-router names
                const isRouterLike =
                    targetText === 'app' ||
                    targetText === 'router' ||
                    targetText === 'api' ||
                    targetText === 'grafana' ||
                    targetText === 'deviceProxy';
                if (!isRouterLike) {
                    ts.forEachChild(node, visit);
                    return;
                }

                const pathArg = routePath(node.arguments, source);
                if (pathArg === undefined) {
                    // app.use without path, or non-string path — skip
                    ts.forEachChild(node, visit);
                    return;
                }

                const chain = middlewareOf(node.arguments, source);

                // app.use('/prefix', …subRouter/middleware…) is a mount.
                // Two-arg form is the classic sub-router; multi-arg form
                // (e.g. `app.use('/uploads/x', isLoggedIn, csp, express.static(…))`)
                // is a static / closure-wrapped mount that still needs to
                // surface in the inventory with its middleware chain.
                if (verb === 'use') {
                    if (node.arguments.length >= 2) {
                        mounts.push({
                            prefix: pathArg,
                            middleware: chain,
                            sourceFile,
                            sourceLine: lineOf(node, source)
                        });
                        const last = node.arguments[node.arguments.length - 1];
                        const name =
                            injectedRouteClassName(last, source) ??
                            mountedRouterName(last);
                        const target = name && importedModuleOf(source, name);
                        if (
                            target &&
                            !returnsRequestHandler(target.file, target.exported)
                        ) {
                            const routerSource = sourceByFile.get(target.file);
                            routerMounts.set(target.file, [
                                ...(routerMounts.get(target.file) ?? []),
                                {
                                    prefix: pathArg,
                                    middleware: chain,
                                    // Undefined (whole file) for a factory call or a route class.
                                    routerName:
                                        ts.isIdentifier(last) && routerSource
                                            ? exportedLocalName(
                                                  routerSource,
                                                  target.exported
                                              )
                                            : undefined
                                }
                            ]);
                        }
                    }
                    ts.forEachChild(node, visit);
                    return;
                }

                const route: HttpRoute = {
                    method: verb.toUpperCase(),
                    path: pathArg,
                    middleware: chain,
                    sourceFile,
                    sourceLine: lineOf(node, source),
                    authModel: authModelFromMiddleware(chain)
                };
                routes.push(route);
                routerNames.set(route, targetText);
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(source, visit);
    }

    // A router mounted twice serves its routes under both prefixes.
    const mounted: HttpRoute[] = routes.flatMap((r) => {
        const found = routerMounts
            .get(r.sourceFile)
            ?.filter(
                (mount) =>
                    mount.routerName === undefined ||
                    mount.routerName === routerNames.get(r)
            );
        if (!found?.length) return [r];
        return found.map((mount) => {
            const middleware = [...mount.middleware, ...r.middleware];
            return {
                ...r,
                mount: mount.prefix,
                middleware,
                authModel: authModelFromMiddleware(middleware)
            };
        });
    });
    routes.length = 0;
    routes.push(...mounted);

    routes.sort((a, b) => {
        const ap = (a.mount ?? '') + a.path;
        const bp = (b.mount ?? '') + b.path;
        if (ap !== bp) return ap.localeCompare(bp);
        return a.method.localeCompare(b.method);
    });
    mounts.sort((a, b) => a.prefix.localeCompare(b.prefix));

    const byAuthModel: Record<string, number> = {};
    for (const r of routes) {
        byAuthModel[r.authModel] = (byAuthModel[r.authModel] ?? 0) + 1;
    }

    return {
        generator: 'backend-http-inventory',
        version: 1,
        totals: {
            routes: routes.length,
            mounts: mounts.length,
            byAuthModel
        },
        mounts,
        routes
    };
}

export function renderMarkdown(inv: HttpInventory): string {
    const sourceFiles = [...inv.routes, ...inv.mounts].map((r) => r.sourceFile);
    const header = provenanceHeader('Backend HTTP Inventory', [
        `${commonFolder(sourceFiles)}/**/*.ts`
    ]);
    const totals = inv.totals;
    const summary = [
        '## Totals',
        '',
        `- HTTP routes: **${totals.routes}**`,
        `- Mount points (\`app.use(path, router)\`): **${totals.mounts}**`,
        '- By auth model:',
        ...Object.entries(totals.byAuthModel)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => `  - \`${k}\`: **${v}**`),
        ''
    ].join('\n');

    const mountTable = [
        '## Mount points',
        '',
        '| Prefix | Auth | Middleware | Source |',
        '|---|---|---|---|',
        ...inv.mounts.map((m) => {
            const auth = authModelFromMiddleware(m.middleware ?? []);
            const mw = mdEscape((m.middleware ?? []).join(', '));
            return `| \`${m.prefix}\` | ${auth} | ${mw} | [${m.sourceFile}:${m.sourceLine}](../../${m.sourceFile}#L${m.sourceLine}) |`;
        }),
        ''
    ].join('\n');

    const routeTable = [
        '## Routes',
        '',
        '| Method | Path | Full path | Auth | Middleware | Source |',
        '|---|---|---|---|---|---|',
        ...inv.routes.map((r) => {
            const fullPath = (r.mount ?? '') + r.path;
            return `| \`${r.method}\` | \`${r.path}\` | \`${fullPath}\` | ${r.authModel} | ${mdEscape(r.middleware.join(', '))} | [${r.sourceFile}:${r.sourceLine}](../../${r.sourceFile}#L${r.sourceLine}) |`;
        }),
        ''
    ].join('\n');

    return [header, summary, mountTable, routeTable].join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const inv = generate();
    writeOutputs('backend-http-inventory', inv, renderMarkdown(inv));
    console.log(
        `[backend-http-inventory] ${inv.totals.routes} routes | ${inv.totals.mounts} mounts | auth: ${JSON.stringify(inv.totals.byAuthModel)}`
    );
}

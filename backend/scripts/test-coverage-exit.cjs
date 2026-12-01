// Vitest stops fork workers with SIGTERM; a normal exit lets V8 write NODE_V8_COVERAGE data.
process.on('SIGTERM', () => process.exit(143));

export function isNodeRedPath(path: string): boolean {
    return path === '/node-red' || path.startsWith('/node-red/');
}

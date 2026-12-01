import {
    type CleanFinding,
    finding,
    type ModuleFile,
    production
} from './common';

/** R5: the sub-folders of api/ and the file suffix each one holds. */
export const API_SUFFIXES: Readonly<Record<string, string>> = {
    controllers: '.controller.ts',
    rpc: '.rpc.ts',
    permissions: '.permission.ts',
    dto: '.dto.ts'
};

export function apiNameProblem(inner: string): string | undefined {
    const parts = inner.split('/');
    if (parts[0] !== 'api' || parts.length < 3) return undefined;
    const suffix = API_SUFFIXES[parts[1]];
    if (suffix === undefined) return undefined;
    const base = parts[parts.length - 1];
    return base.endsWith(suffix)
        ? undefined
        : `${base} in api/${parts[1]}/ must end in ${suffix}`;
}

/** R5: api/controllers/*.controller.ts, api/rpc/*.rpc.ts, api/permissions/*.permission.ts, api/dto/*.dto.ts. */
export function apiFileNames(files: readonly ModuleFile[]): CleanFinding[] {
    return production(files).flatMap((f) => {
        const problem = apiNameProblem(f.inner);
        return problem ? [finding('api-file-names', f, 0, problem)] : [];
    });
}

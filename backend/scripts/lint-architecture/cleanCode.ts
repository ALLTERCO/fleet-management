// Clean code rules as named, zero-baseline rules.
// They run only for the modules in CLEAN_CODE_SCOPE and are never read from a baseline.

import {apiFileNames} from './cleanCode/api';
import {commentRestatesName, commentStyle} from './cleanCode/comments';
import {
    CLEAN_CODE_SCOPE,
    type CleanFinding,
    loadModuleFiles
} from './cleanCode/common';
import {
    configLoggingExports,
    duplicateHelpers,
    errors,
    namedConstants,
    typeHygiene,
    unusedExports
} from './cleanCode/hygiene';
import {importPaths, namespaceImports} from './cleanCode/imports';
import {
    aliasConfig,
    editorSetup,
    everyModuleInScope,
    folderTableR5,
    noSelfGrantedRise
} from './cleanCode/meta';
import {fileNames, noBarrels, oneThing} from './cleanCode/names';
import {
    moduleExportsPublicOnly,
    moduleListConstant
} from './cleanCode/nestModule';
import {
    portHasToken,
    portNeedsReason,
    singleImplAbstract
} from './cleanCode/ports';
import {
    moduleLayout,
    noComponentBase,
    portsAndAdapters,
    readmeSections,
    testPathMirrors
} from './cleanCode/structure';

export {CLEAN_CODE_SCOPE} from './cleanCode/common';

export type {CleanFinding} from './cleanCode/common';

/** Each rule id with the 6.11 rule it checks. */
export const CLEAN_RULES = {
    'module-layout': 'R5',
    'no-component-base': 'R2',
    'no-string-token': 'R4',
    'no-slot-or-wiring': 'R4',
    'port-has-token': 'R4',
    'port-needs-reason': 'R4',
    'single-impl-abstract': 'R4',
    'api-file-names': 'R5',
    'module-list-constant': 'R28',
    'module-exports-public-only': 'R27',
    'comment-restates-name': 'R22',
    'editor-setup': 'R29',
    'adapter-implements': 'R4',
    'readme-sections': 'R8',
    'test-path-mirrors': 'R11',
    'class-file-one-thing': 'R3',
    'utils-file-pure-shape': 'R3',
    'helper-outside-utils': 'R3',
    'file-name-style': 'R13',
    'file-name-class-name': 'R13',
    'no-barrel': 'R14',
    'no-relative-escape': 'R15',
    'alias-import': 'R15',
    'alias-config': 'R15',
    'no-namespace-import': 'R16',
    'no-literal-names': 'R17',
    'no-empty-catch': 'R18',
    'domain-error-outside-api': 'R18',
    'duplicate-helper': 'R19',
    'no-any': 'R20',
    'no-double-cast': 'R20',
    'max-params': 'R20',
    'shared-type-location': 'R20',
    'unused-export': 'R20',
    'no-process-env': 'R21',
    'no-console': 'R21',
    'no-default-export': 'R21',
    'comment-style': 'R22',
    'folder-table-r5': 'R9',
    'no-self-granted-rise': 'R23'
} as const;

export const CLEAN_RULE_IDS = Object.keys(CLEAN_RULES) as CleanRuleId[];
export type CleanRuleId = keyof typeof CLEAN_RULES;

export function checkCleanModule(root: string, module: string): CleanFinding[] {
    const files = loadModuleFiles(root, module);
    return [
        ...moduleLayout(module, files),
        ...noComponentBase(files),
        ...portsAndAdapters(files),
        ...portHasToken(files),
        ...portNeedsReason(files),
        ...singleImplAbstract(files),
        ...apiFileNames(files),
        ...moduleListConstant(files),
        ...moduleExportsPublicOnly(files),
        ...readmeSections(root, module),
        ...testPathMirrors(root, module, files),
        ...oneThing(files),
        ...fileNames(files),
        ...noBarrels(files),
        ...importPaths(module, files),
        ...namespaceImports(files),
        ...namedConstants(files),
        ...errors(files),
        ...duplicateHelpers(files),
        ...typeHygiene(files),
        ...unusedExports(root, files),
        ...configLoggingExports(files),
        ...commentStyle(files),
        ...commentRestatesName(files)
    ];
}

export function checkCleanCode(root: string): CleanFinding[] {
    if (CLEAN_CODE_SCOPE.length === 0) return [];
    // The folder table and the lint scripts still serve modules that are not moved yet.
    const wholeRepo = everyModuleInScope(root);
    return [
        ...CLEAN_CODE_SCOPE.flatMap((m) => checkCleanModule(root, m)),
        ...(wholeRepo ? folderTableR5() : []),
        ...aliasConfig(root),
        ...editorSetup(root),
        ...noSelfGrantedRise(root, wholeRepo)
    ];
}

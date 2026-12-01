// Typed wrappers for the reporttemplate.* RPC surface — saved, named report
// configurations an org can re-run.

import {sendRPC} from '@/tools/websocket';

const FM = 'FLEET_MANAGER';

export type ReportTemplateKind = 'energy' | 'interval';

// Role-gated sections a template may allowlist. Mirrors REPORT_SECTION_IDS on
// the backend (types/api/reporttemplate.ts) — the RPC boundary has no shared
// import. Empty/all-selected means no restriction.
export const REPORT_SECTIONS: {id: string; label: string}[] = [
    {id: 'demand', label: 'Demand'},
    {id: 'solar', label: 'Solar'},
    {id: 'battery', label: 'Battery'},
    {id: 'ev', label: 'EV'},
    {id: 'tenant', label: 'Tenant'}
];

export interface ReportTemplate {
    id: string;
    name: string;
    description: string | null;
    kind: ReportTemplateKind;
    params: Record<string, unknown>;
    sectionsEnabled: string[] | null;
    createdBy: string | null;
    createdAt: string;
    updatedAt: string | null;
}

export interface ReportTemplateCreateInput {
    name: string;
    description?: string | null;
    kind: ReportTemplateKind;
    params: Record<string, unknown>;
    sectionsEnabled?: string[] | null;
}

export interface ReportTemplateUpdateInput {
    id: string;
    name?: string;
    description?: string | null;
    params?: Record<string, unknown>;
    sectionsEnabled?: string[] | null;
}

export function listReportTemplates(): Promise<{templates: ReportTemplate[]}> {
    return sendRPC(FM, 'reporttemplate.list', {});
}

export function createReportTemplate(
    input: ReportTemplateCreateInput
): Promise<ReportTemplate> {
    return sendRPC(FM, 'reporttemplate.create', input);
}

export function updateReportTemplate(
    input: ReportTemplateUpdateInput
): Promise<ReportTemplate> {
    return sendRPC(FM, 'reporttemplate.update', input);
}

export function deleteReportTemplate(id: string): Promise<{deleted: boolean}> {
    return sendRPC(FM, 'reporttemplate.delete', {id});
}

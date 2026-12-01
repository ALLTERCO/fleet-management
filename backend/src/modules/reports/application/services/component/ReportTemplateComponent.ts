// reporttemplate.* — save, list, fetch, and delete named report configurations.

import {Inject, Injectable} from '@nestjs/common';

import {incrementLabeledCounter} from '../../../../../platform/observability/Observability';
import Component from '../../../../../platform/rpc/component/Component';
import RpcError from '../../../../../platform/rpc/types/RpcError';
import {validateOrThrow} from '../../../../../platform/rpc/utils/validateOrThrow';
import {
    REPORT_GENERATE_ENERGY_PARAMS_SCHEMA,
    REPORT_GENERATE_ENVIRONMENT_PARAMS_SCHEMA,
    REPORT_GENERATE_PARAMS_SCHEMA
} from '../../../../../types/api/report';
import {
    REPORT_TEMPLATE_CREATE_PARAMS_SCHEMA,
    REPORT_TEMPLATE_DELETE_PARAMS_SCHEMA,
    REPORT_TEMPLATE_DESCRIBE,
    REPORT_TEMPLATE_GET_PARAMS_SCHEMA,
    REPORT_TEMPLATE_LIST_PARAMS_SCHEMA,
    REPORT_TEMPLATE_RUN_PARAMS_SCHEMA,
    REPORT_TEMPLATE_UPDATE_PARAMS_SCHEMA,
    type ReportTemplateCreateParams,
    type ReportTemplateDeleteParams,
    type ReportTemplateGetParams,
    type ReportTemplateKind,
    type ReportTemplateRunParams,
    type ReportTemplateUpdateParams
} from '../../../../../types/api/reporttemplate';
import {IdentityAccessFacade} from '../../../../identity-access/public/facade/identityAccess.facade';
import {REPORT_TEMPLATE_DEPS} from '../../types/reports.tokens';
import {templateReportRequest} from '../../utils/report/templateReportRequest';

import type {Caller} from '../../../../../platform/rpc/Caller';
import type {DescribeOutput} from '../../../../../platform/rpc/types/describe';
import type {
    createReportTemplate,
    deleteReportTemplate,
    getReportTemplate,
    listReportTemplates,
    reportTemplateNameExists,
    updateReportTemplate
} from '../../../adapters/repositories/reportTemplateRepository';
import type {ReportJobService} from '../report/reportJobService';

function requireOrg(sender: Caller): string {
    const orgId = sender.getOrganizationId();
    if (!orgId) throw RpcError.Unauthorized();
    return orgId;
}

// The report request schema a template's params must validate against, by kind.
// energy and environment each have their own; interval uses the generic request.
function paramSchemaFor(kind: ReportTemplateKind) {
    if (kind === 'energy') return REPORT_GENERATE_ENERGY_PARAMS_SCHEMA;
    if (kind === 'environment')
        return REPORT_GENERATE_ENVIRONMENT_PARAMS_SCHEMA;
    return REPORT_GENERATE_PARAMS_SCHEMA;
}

// Single source of truth for the duplicate-name rejection.
function nameTakenError(name: string): RpcError {
    return RpcError.InvalidParams(
        `A report template named '${name}' already exists`
    );
}

// Collaborators, injectable so the orchestration is testable without a database
// or the report engine. Production wires the real repository + job entrypoint.
export interface ReportTemplateDeps {
    create: typeof createReportTemplate;
    update: typeof updateReportTemplate;
    remove: typeof deleteReportTemplate;
    get: typeof getReportTemplate;
    list: typeof listReportTemplates;
    nameExists: typeof reportTemplateNameExists;
    startJob: ReportJobService['startReportJob'];
}

// A report template is not a report: no scope selector names it.
const NOT_A_REPORT_ID = (): undefined => undefined;

@Injectable()
export default class ReportTemplateComponent extends Component {
    constructor(
        @Inject(REPORT_TEMPLATE_DEPS) private readonly deps: ReportTemplateDeps,
        private readonly identityAccess: IdentityAccessFacade
    ) {
        super('reporttemplate', {
            set_config_methods: false,
            auto_apply_config: false,
            viewer_visible: true
        });
    }

    // Insert, translating a unique-name race (23505) into a clean error so the
    // caller's flow stays free of error-handling noise.
    async #insert(
        orgId: string,
        input: ReportTemplateCreateParams & {createdBy: string | null}
    ) {
        try {
            return await this.deps.create(orgId, input);
        } catch (err) {
            if ((err as {code?: string}).code === '23505') {
                throw nameTakenError(input.name);
            }
            throw err;
        }
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return REPORT_TEMPLATE_DESCRIBE;
    }

    @Component.Expose('Create')
    @Component.CrudPermission('reports', 'update')
    async create(params: unknown, sender: Caller) {
        const p = validateOrThrow<ReportTemplateCreateParams>(
            params,
            REPORT_TEMPLATE_CREATE_PARAMS_SCHEMA
        );
        // The saved params must be a valid, re-runnable request for the kind.
        validateOrThrow(p.params, paramSchemaFor(p.kind));
        const orgId = requireOrg(sender);
        if (await this.deps.nameExists(orgId, p.name)) {
            throw nameTakenError(p.name);
        }
        const created = await this.#insert(orgId, {
            ...p,
            createdBy: sender.getUserId() ?? null
        });
        incrementLabeledCounter('fm_report_template_created', {kind: p.kind});
        return created;
    }

    @Component.Expose('Update')
    @Component.CrudPermission('reports', 'update', NOT_A_REPORT_ID)
    async update(params: unknown, sender: Caller) {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'update'
        );
        const p = validateOrThrow<ReportTemplateUpdateParams>(
            params,
            REPORT_TEMPLATE_UPDATE_PARAMS_SCHEMA
        );
        const orgId = requireOrg(sender);
        const existing = await this.deps.get(orgId, p.id);
        if (!existing) throw RpcError.NotFound('report_template', p.id);
        // New params (if any) must still be a valid request for this kind.
        if (p.params !== undefined) {
            validateOrThrow(p.params, paramSchemaFor(existing.kind));
        }
        if (
            p.name !== undefined &&
            p.name.toLowerCase() !== existing.name.toLowerCase() &&
            (await this.deps.nameExists(orgId, p.name))
        ) {
            throw nameTakenError(p.name);
        }
        const updated = await this.deps.update(orgId, p.id, {
            name: p.name,
            description: p.description,
            params: p.params,
            sectionsEnabled: p.sectionsEnabled
        });
        if (!updated) throw RpcError.NotFound('report_template', p.id);
        return updated;
    }

    @Component.Expose('List')
    @Component.CrudPermission('reports', 'read')
    async list(params: unknown, sender: Caller) {
        validateOrThrow<Record<string, never>>(
            params ?? {},
            REPORT_TEMPLATE_LIST_PARAMS_SCHEMA
        );
        return {templates: await this.deps.list(requireOrg(sender))};
    }

    @Component.Expose('Get')
    @Component.CrudPermission('reports', 'read', NOT_A_REPORT_ID)
    async get(params: unknown, sender: Caller) {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'read'
        );
        const p = validateOrThrow<ReportTemplateGetParams>(
            params,
            REPORT_TEMPLATE_GET_PARAMS_SCHEMA
        );
        const template = await this.deps.get(requireOrg(sender), p.id);
        if (!template) throw RpcError.NotFound('report_template', p.id);
        return template;
    }

    @Component.Expose('Delete')
    @Component.CrudPermission('reports', 'update', NOT_A_REPORT_ID)
    async delete(params: unknown, sender: Caller) {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'update'
        );
        const p = validateOrThrow<ReportTemplateDeleteParams>(
            params,
            REPORT_TEMPLATE_DELETE_PARAMS_SCHEMA
        );
        if (!(await this.deps.remove(requireOrg(sender), p.id))) {
            throw RpcError.NotFound('report_template', p.id);
        }
        return {deleted: true};
    }

    @Component.Expose('Run')
    @Component.CrudPermission('reports', 'update', NOT_A_REPORT_ID)
    @Component.RateLimit('expensive')
    async run(params: unknown, sender: Caller) {
        await this.identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'update'
        );
        const p = validateOrThrow<ReportTemplateRunParams>(
            params,
            REPORT_TEMPLATE_RUN_PARAMS_SCHEMA
        );
        const template = await this.deps.get(requireOrg(sender), p.id);
        if (!template) throw RpcError.NotFound('report_template', p.id);
        incrementLabeledCounter('fm_report_template_run', {
            kind: template.kind
        });
        // Route through the one report entrypoint: start a job from the saved
        // request and return its id. The caller polls report.GetReport.
        return this.deps.startJob(templateReportRequest(template), sender);
    }
}

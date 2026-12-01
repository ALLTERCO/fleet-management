// bill.* — record/read/delete actual utility bills for report reconciliation.

import {
    BILL_DELETE_PARAMS_SCHEMA,
    BILL_DESCRIBE,
    BILL_LIST_PARAMS_SCHEMA,
    type BillDeleteParams,
    type BillListParams
} from '@contracts/bill';
import {
    BillImportParamsSchemaDto,
    BillQuoteParamsSchemaDto,
    BillSetParamsSchemaDto
} from '@contracts/bill.params.dto';
import {identityAccess} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import Component from '@platform/rpc/component/Component';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow';
import {DomainError} from '@platform/shared/errors/domainError';

import {
    deleteBillActual,
    importBillActuals,
    listBillActuals,
    setBillActual
} from '../../../adapters/repositories/billActualsRepository';
import {
    NOT_A_REPORT_ID,
    requireOrg,
    validatePeriod
} from '../../utils/energyBillActualComponent.util';
import {
    assertUniqueBillImportIdentities,
    billListRangeError
} from '../../utils/energyBillActualsRepository.util';
import {BillingQuote} from '../billing/billingQuote';

import type {Caller} from '@platform/rpc/Caller';
import type {DescribeOutput} from '@platform/rpc/types/describe';

@Injectable()
export class BillActualComponent extends Component {
    constructor(private readonly billingQuote: BillingQuote) {
        super('bill', {
            set_config_methods: false,
            auto_apply_config: false,
            viewer_visible: true
        });
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return BILL_DESCRIBE;
    }

    @Component.Expose('Set', {params: BillSetParamsSchemaDto})
    @Component.CrudPermission('reports', 'update')
    async set(p: BillSetParamsSchemaDto, sender: Caller) {
        validatePeriod(p);
        return setBillActual(requireOrg(sender), p);
    }

    @Component.Expose('List')
    @Component.CrudPermission('reports', 'read')
    async list(params: unknown, sender: Caller) {
        const p = validateOrThrow<BillListParams>(
            params ?? {},
            BILL_LIST_PARAMS_SCHEMA
        );
        const rangeError = billListRangeError(p);
        if (rangeError) throw DomainError.invalidParams(rangeError);
        return listBillActuals(requireOrg(sender), p);
    }

    @Component.Expose('Import', {params: BillImportParamsSchemaDto})
    @Component.CrudPermission('reports', 'update')
    @Component.RateLimit('expensive')
    async import(p: BillImportParamsSchemaDto, sender: Caller) {
        for (const bill of p.bills) validatePeriod(bill);
        try {
            assertUniqueBillImportIdentities(p.bills);
        } catch (error) {
            throw DomainError.invalidParams((error as Error).message);
        }
        return {bills: await importBillActuals(requireOrg(sender), p.bills)};
    }

    @Component.Expose('Delete')
    @Component.CrudPermission('reports', 'update', NOT_A_REPORT_ID)
    async delete(params: unknown, sender: Caller) {
        await identityAccess.requireTenantWideComponentPermission(
            sender,
            'reports',
            'update'
        );
        const p = validateOrThrow<BillDeleteParams>(
            params,
            BILL_DELETE_PARAMS_SCHEMA
        );
        if (!(await deleteBillActual(requireOrg(sender), p.id))) {
            throw DomainError.notFound('bill', String(p.id));
        }
        return {deleted: true};
    }

    @Component.Expose('Quote', {params: BillQuoteParamsSchemaDto})
    @Component.CrudPermission('reports', 'read', NOT_A_REPORT_ID)
    @Component.RateLimit('billing')
    async quote(p: BillQuoteParamsSchemaDto, sender: Caller) {
        return this.billingQuote.calculateBillingQuote(p, sender);
    }
}

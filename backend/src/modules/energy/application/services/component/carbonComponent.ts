import {
    CARBON_DESCRIBE,
    CARBON_LIST_PARAMS_SCHEMA,
    type CarbonListParams
} from '@contracts/carbon.js';
import {
    CarbonCalculateBreakdownParamsSchemaDto,
    CarbonCalculateParamsSchemaDto,
    CarbonPriceSpecSchemaDto,
    EmissionFactorSpecSchemaDto
} from '@contracts/carbon.params.dto';
import {Injectable} from '@nestjs/common';
import Component from '@platform/rpc/component/Component.js';
import {validateOrThrow} from '@platform/rpc/utils/validateOrThrow.js';

import {CarbonRepository} from '../../../adapters/repositories/carbonRepository.js';
import {NOT_A_REPORT_ID} from '../../utils/energyCarbonComponent.util';
import {CarbonBreakdownHandler} from '../carbon/carbonBreakdownHandler.js';
import {
    handleAddEmissionFactor,
    handleAddPrice,
    handleCalculate,
    handleListEmissionFactors,
    handleListPrices
} from '../carbon/carbonHandlers.js';
import {CarbonResolver} from '../report/carbonResolver.js';

import type {Caller} from '@platform/rpc/Caller.js';
import type {DescribeOutput} from '@platform/rpc/types/describe.js';

@Injectable()
export class CarbonComponent extends Component {
    constructor(
        private readonly carbonRepository: CarbonRepository,
        private readonly carbonBreakdown: CarbonBreakdownHandler,
        private readonly carbonResolver: CarbonResolver
    ) {
        super('carbon', {set_config_methods: false, auto_apply_config: false});
    }

    protected override getDefaultConfig(): Record<string, never> {
        return {};
    }

    @Component.NoAudit
    @Component.Expose('Describe')
    @Component.NoPermissions
    describe(): DescribeOutput {
        return CARBON_DESCRIBE;
    }

    @Component.Expose('ListEmissionFactors')
    @Component.CrudPermission('reports', 'read')
    async listEmissionFactors(params: unknown, sender: Caller) {
        const validated = validateOrThrow<CarbonListParams>(
            params ?? {},
            CARBON_LIST_PARAMS_SCHEMA
        );
        return handleListEmissionFactors(
            validated,
            sender,
            this.carbonRepository
        );
    }

    @Component.Expose('AddEmissionFactor', {
        params: EmissionFactorSpecSchemaDto
    })
    @Component.CrudPermission('reports', 'create', NOT_A_REPORT_ID)
    async addEmissionFactor(
        validated: EmissionFactorSpecSchemaDto,
        sender: Caller
    ) {
        return handleAddEmissionFactor(
            validated,
            sender,
            this.carbonRepository
        );
    }

    @Component.Expose('ListPrices')
    @Component.CrudPermission('reports', 'read')
    async listPrices(params: unknown, sender: Caller) {
        const validated = validateOrThrow<CarbonListParams>(
            params ?? {},
            CARBON_LIST_PARAMS_SCHEMA
        );
        return handleListPrices(validated, sender, this.carbonRepository);
    }

    @Component.Expose('AddPrice', {params: CarbonPriceSpecSchemaDto})
    @Component.CrudPermission('reports', 'create', NOT_A_REPORT_ID)
    async addPrice(validated: CarbonPriceSpecSchemaDto, sender: Caller) {
        return handleAddPrice(validated, sender, this.carbonRepository);
    }

    @Component.Expose('Calculate', {params: CarbonCalculateParamsSchemaDto})
    @Component.CrudPermission('reports', 'read')
    async calculate(validated: CarbonCalculateParamsSchemaDto, sender: Caller) {
        return handleCalculate(
            validated,
            sender,
            this.carbonRepository,
            this.carbonResolver
        );
    }

    @Component.Expose('CalculateBreakdown', {
        params: CarbonCalculateBreakdownParamsSchemaDto
    })
    @Component.CrudPermission('reports', 'read')
    @Component.RateLimit('expensive')
    async calculateBreakdown(
        validated: CarbonCalculateBreakdownParamsSchemaDto,
        sender: Caller
    ) {
        return this.carbonBreakdown.handleCarbonCalculateBreakdown(
            validated,
            sender,
            this.carbonRepository
        );
    }
}

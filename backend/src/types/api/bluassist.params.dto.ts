// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    IsBoolean,
    IsIn,
    IsInt,
    IsNumber,
    IsObject,
    IsString,
    Matches,
    Max,
    Min
} from 'class-validator';

import {
    Description,
    Field,
    Optional,
    PublishedOnly,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class BluAssistScanParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsBoolean()) active?: boolean;
    @Field(Optional(), IsInt(), Min(1), Max(30000)) duration_ms?: number;
    @Field(Optional(), IsNumber(), Min(2.5), Max(10240)) window_ms?: number;
    @Field(Optional(), IsNumber(), Min(2.5), Max(10240)) interval_ms?: number;
    @Field(Optional(), IsInt(), Min(-100), Max(0)) rssi_thr?: number;
    @Field(Optional(), IsBoolean()) shellyOnly?: boolean;
}

export class BluAssistConnectParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), Matches(/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}(,[0-9])?$/))
    addr!: string;
    @Field(Optional(), IsInt(), Min(1000), Max(60000)) timeout_ms?: number;
}

export class BluAssistDisconnectParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsInt()) conn_id?: number;
    @Field(
        Optional(),
        IsString(),
        Matches(/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}(,[0-9])?$/)
    )
    addr?: string;
}

export class BluAssistDiscoverParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(Optional(), IsInt()) conn_id?: number;
    @Field(
        Optional(),
        IsString(),
        Matches(/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}(,[0-9])?$/)
    )
    addr?: string;
}

export class BluAssistReadParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) conn_id!: number;
    @Field(Optional(), IsInt()) handle?: number;
    @Field(Optional(), IsString()) svc?: string;
    @Field(Optional(), IsString()) chr?: string;
}

export class BluAssistWriteParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) conn_id!: number;
    @Field(IsString(), Matches(/^([0-9a-fA-F]{2})*$/))
    data!: string;
    @Field(Optional(), IsInt()) handle?: number;
    @Field(Optional(), IsString()) svc?: string;
    @Field(Optional(), IsString()) chr?: string;
    @Field(Optional(), IsBoolean()) response?: boolean;
}

export class BluAssistSetNotifyParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsInt()) conn_id!: number;
    @Field(IsString(), IsIn(['none', 'notify', 'indicate'])) mode!:
        | 'none'
        | 'notify'
        | 'indicate';
    @Field(Optional(), IsInt()) handle?: number;
    @Field(Optional(), IsString()) svc?: string;
    @Field(Optional(), IsString()) chr?: string;
}

export class BluAssistBondEnParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsBoolean()) enable!: boolean;
}

export class BluAssistAddrParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), Matches(/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}(,[0-9])?$/))
    addr!: string;
}

export class BluAssistConnectionListParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
}

export class BluAssistCallParamsSchemaDto {
    @Field(
        IsString(),
        StringMinLength(1),
        StringMaxLength(120),
        Description('Target Shelly device identifier')
    )
    shellyID!: string;
    @Field(IsString(), Matches(/^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}(,[0-9])?$/))
    addr!: string;
    @Field(IsString(), StringMinLength(1), StringMaxLength(64)) method!: string;
    @Field(Optional(), IsObject(), PublishedOnly({additionalProperties: true}))
    params?: Record<string, unknown>;
}

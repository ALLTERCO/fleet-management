// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
    IsString,
    Max,
    Min
} from 'class-validator';

import {
    Field,
    MaxProperties,
    NestedDto,
    Optional,
    StringMinLength
} from './_dtoClass';

export class AttributeWindowParamsSchemaScopeDto {
    @Field(Optional(), IsInt(), Min(1)) groupId?: number;
    @Field(Optional(), IsInt(), Min(1)) locationId?: number;
    @Field(Optional(), IsInt(), Min(1)) tagId?: number;
}

export class AttributeWindowParamsSchemaDto {
    @Field(IsString(), IsIn(['consumption', 'power', 'voltage', 'temperature']))
    metric!: 'consumption' | 'power' | 'voltage' | 'temperature';
    @Field(IsString(), StringMinLength(1)) from!: string;
    @Field(IsString(), StringMinLength(1)) to!: string;
    @Field(
        Optional(),
        NestedDto(() => AttributeWindowParamsSchemaScopeDto),
        MaxProperties(1)
    )
    scope?: AttributeWindowParamsSchemaScopeDto;
    @Field(
        Optional(),
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(200),
        IsString({each: true}),
        StringMinLength(1, {each: true})
    )
    devices?: string[];
    @Field(Optional(), IsInt(), Min(1), Max(50)) topN?: number;
    @Field(Optional(), IsString(), IsIn(['sum', 'avg', 'max', 'latest']))
    aggregation?: 'sum' | 'avg' | 'max' | 'latest';
}

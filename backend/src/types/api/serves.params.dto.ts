// RPC params DTO classes generated from the JSON Schemas of the sibling file (dtoSchema() equals each schema).
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsNumber,
    IsString,
    Min
} from 'class-validator';

import {
    Field,
    NestedDto,
    Nullable,
    Optional,
    StringMaxLength,
    StringMinLength
} from './_dtoClass';

export class ServesSetParamsSchemaSourceDto {
    @Field(IsString(), IsIn(['device', 'group'])) kind!: 'device' | 'group';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
}

export class ServesSetParamsSchemaTargetsDto {
    @Field(IsString(), IsIn(['device', 'group', 'location'])) kind!:
        | 'device'
        | 'group'
        | 'location';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
    @Field(Optional(), IsNumber(), Min(1), Nullable()) weight?: number | null;
}

export class ServesSetParamsSchemaDto {
    @Field(NestedDto(() => ServesSetParamsSchemaSourceDto))
    source!: ServesSetParamsSchemaSourceDto;
    @Field(
        IsArray(),
        ArrayMinSize(1),
        ArrayMaxSize(100),
        NestedDto(() => ServesSetParamsSchemaTargetsDto, {each: true})
    )
    targets!: ServesSetParamsSchemaTargetsDto[];
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'serves:serves',
            'serves:powers',
            'serves:cools',
            'serves:heats',
            'serves:measures'
        ])
    )
    relation?:
        | 'serves:serves'
        | 'serves:powers'
        | 'serves:cools'
        | 'serves:heats'
        | 'serves:measures';
}

export class ServesUnsetParamsSchemaSourceDto {
    @Field(IsString(), IsIn(['device', 'group'])) kind!: 'device' | 'group';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
}

export class ServesUnsetParamsSchemaTargetDto {
    @Field(IsString(), IsIn(['device', 'group', 'location'])) kind!:
        | 'device'
        | 'group'
        | 'location';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
}

export class ServesUnsetParamsSchemaDto {
    @Field(NestedDto(() => ServesUnsetParamsSchemaSourceDto))
    source!: ServesUnsetParamsSchemaSourceDto;
    @Field(
        Optional(),
        NestedDto(() => ServesUnsetParamsSchemaTargetDto)
    )
    target?: ServesUnsetParamsSchemaTargetDto;
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'serves:serves',
            'serves:powers',
            'serves:cools',
            'serves:heats',
            'serves:measures'
        ])
    )
    relation?:
        | 'serves:serves'
        | 'serves:powers'
        | 'serves:cools'
        | 'serves:heats'
        | 'serves:measures';
}

export class ServesListParamsSchemaSourceDto {
    @Field(IsString(), IsIn(['device', 'group'])) kind!: 'device' | 'group';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
}

export class ServesListParamsSchemaTargetDto {
    @Field(IsString(), IsIn(['device', 'group', 'location'])) kind!:
        | 'device'
        | 'group'
        | 'location';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
}

export class ServesListParamsSchemaDto {
    @Field(
        Optional(),
        NestedDto(() => ServesListParamsSchemaSourceDto)
    )
    source?: ServesListParamsSchemaSourceDto;
    @Field(
        Optional(),
        NestedDto(() => ServesListParamsSchemaTargetDto)
    )
    target?: ServesListParamsSchemaTargetDto;
}

export class ServesGetParamsSchemaSourceDto {
    @Field(IsString(), IsIn(['device', 'group'])) kind!: 'device' | 'group';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
}

export class ServesGetParamsSchemaTargetDto {
    @Field(IsString(), IsIn(['device', 'group', 'location'])) kind!:
        | 'device'
        | 'group'
        | 'location';
    @Field(IsString(), StringMinLength(1), StringMaxLength(255)) id!: string;
}

export class ServesGetParamsSchemaDto {
    @Field(NestedDto(() => ServesGetParamsSchemaSourceDto))
    source!: ServesGetParamsSchemaSourceDto;
    @Field(NestedDto(() => ServesGetParamsSchemaTargetDto))
    target!: ServesGetParamsSchemaTargetDto;
    @Field(
        Optional(),
        IsString(),
        IsIn([
            'serves:serves',
            'serves:powers',
            'serves:cools',
            'serves:heats',
            'serves:measures'
        ])
    )
    relation?:
        | 'serves:serves'
        | 'serves:powers'
        | 'serves:cools'
        | 'serves:heats'
        | 'serves:measures';
}

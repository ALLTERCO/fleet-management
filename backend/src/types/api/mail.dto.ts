// Mail.* RPC shapes. The DTO class validates Mail.Send params with
// class-validator and is, under the same name, its TypeScript type; Describe
// publishes dtoSchema(MailSendParamsDto).

import {IsArray, IsString} from 'class-validator';

import {Field, OneOf, OpenDto, Optional} from './_dtoClass';

// One address or a list of them, as nodemailer accepts.
const Address = () =>
    OneOf(IsString(), Field(IsArray(), IsString({each: true})));

// Any other nodemailer message option passes through to the transport.
@OpenDto({explicit: true})
export class MailSendParamsDto {
    @Optional() @IsString() from?: string;
    @Address() to!: string | string[];
    @Optional() @Address() cc?: string | string[];
    @Optional() @Address() bcc?: string | string[];
    @Optional() @IsString() subject?: string;
    @Optional() @IsString() text?: string;
    @Optional() @IsString() html?: string;
}

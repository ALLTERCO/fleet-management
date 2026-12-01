import multer from 'multer';

import {multerTempPath} from './webUploadPaths.util';

import type express from 'express';

// Firmware sends 9 optional text fields; the rest send 2 or 3.
export const UPLOAD_FORM_MAX_FIELDS = 16;
export const UPLOAD_FORM_FIELD_BYTES = 8192;

export function uploadFormLimits(
    fileSizeBytes: number
): NonNullable<multer.Options['limits']> {
    return {
        fileSize: fileSizeBytes,
        files: 1,
        fields: UPLOAD_FORM_MAX_FIELDS,
        parts: UPLOAD_FORM_MAX_FIELDS + 1,
        fieldSize: UPLOAD_FORM_FIELD_BYTES,
        fieldNameSize: 64,
        headerPairs: 32,
        fieldNestingDepth: 0,
        fieldArrayIndexLimit: 0
    };
}

export function createUploadMulter(
    fileSizeBytes: number,
    fileFilter?: multer.Options['fileFilter']
): multer.Multer {
    return multer({
        dest: multerTempPath,
        limits: uploadFormLimits(fileSizeBytes),
        ...(fileFilter ? {fileFilter} : {})
    });
}

export const UPLOAD_TOO_LARGE_CODE = 'upload_too_large';
export const UPLOAD_FORM_INVALID_CODE = 'upload_form_invalid';

// multer has already removed its partial file when it reports an error.
export function uploadFormErrorHandler(
    err: unknown,
    res: express.Response,
    next: express.NextFunction
): void {
    if (!(err instanceof multer.MulterError)) {
        next(err);
        return;
    }
    if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
            error: 'Upload is too large',
            code: UPLOAD_TOO_LARGE_CODE
        });
        return;
    }
    res.status(400).json({
        error: 'Upload form is not accepted',
        code: UPLOAD_FORM_INVALID_CODE,
        reason: err.code
    });
}

// The one multipart step every upload route uses: parse, or answer with a stable code.
export function singleUpload(
    upload: multer.Multer,
    field: string
): express.RequestHandler {
    const parse = upload.single(field);
    return (req, res, next) => {
        parse(req, res, (err?: unknown) => {
            if (err) uploadFormErrorHandler(err, res, next);
            else next();
        });
    };
}

// Refuse before the body is read, so a caller without a user or tenant cannot make the
// server parse a file.
export function requireUploadCaller(options: {
    organization: boolean;
}): express.RequestHandler {
    return (req, res, next) => {
        if (!req.user) {
            res.status(401).json({error: 'unauthorized'});
            return;
        }
        if (options.organization && !req.user.organizationId) {
            res.status(403).json({error: 'no organization'});
            return;
        }
        next();
    };
}

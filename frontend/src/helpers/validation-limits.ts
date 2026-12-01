/** Frontend mirrors of backend schema limits — keep in sync with @api/_shared. */
import {NAME_SCHEMA} from '@api/_shared';

export const NAME_MAX_LENGTH = Number(NAME_SCHEMA.maxLength ?? 120);

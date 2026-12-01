import {ANONYMOUS_USERNAME} from '../../utils/user/anonymous';

import type {user_t} from '../../../../../platform/rpc/types';

export const UNAUTHORIZED_USER: user_t = {
    username: ANONYMOUS_USERNAME,
    password: '',
    permissions: [],
    group: '',
    enabled: false,
    roles: ['none']
};

import type {user_t} from '@platform/rpc/types';
import type {EditorSessionRefusal} from './automationEditorSession.types';

export type EditorSessionCheck =
    | {ok: true; user: user_t}
    | {ok: false; refusal: EditorSessionRefusal};

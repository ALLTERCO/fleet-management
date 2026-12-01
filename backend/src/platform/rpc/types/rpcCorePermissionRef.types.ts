import type {Type} from '@nestjs/common';
import type {ComponentName, CrudAction} from '../../../types/api/permissions';

/** How one RPC method decides who may call it; a module keeps these in a constant table. */
export type RpcPermissionRef =
    | {readonly kind: 'open'}
    | {readonly kind: 'write'}
    | {readonly kind: 'named'; readonly permission: string}
    | {
          readonly kind: 'crud';
          readonly component: ComponentName;
          readonly action: CrudAction;
          /** The params field that names the item; none means the default id fields. */
          readonly itemIdField?: string;
          /** The rule is asked of the whole component, whatever the params name. */
          readonly componentLevel?: true;
      }
    | {
          readonly kind: 'check';
          /** The provider that answers, and the name of its method. */
          readonly owner: Type<object>;
          readonly check: string;
      };

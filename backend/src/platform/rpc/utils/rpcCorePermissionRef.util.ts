import type {Type} from '@nestjs/common';
import type {ComponentName, CrudAction} from '../../../types/api/permissions';
import type {Caller} from '../Caller';
import type {RpcPermissionRef} from '../types/rpcCorePermissionRef.types';

/** The methods of O that take the sender (and maybe the params) and answer yes or no. */
type CheckName<O> = {
    [K in keyof O & string]: O[K] extends (
        sender: Caller,
        params: never
    ) => boolean | Promise<boolean>
        ? K
        : never;
}[keyof O & string];

/** Builders for the permission references a module's constant table holds. */
export const rpcPermission = {
    /** Anyone who may reach the namespace (a read). */
    open(): RpcPermissionRef {
        return {kind: 'open'};
    },
    /** Callers who may write; viewers are refused. */
    write(): RpcPermissionRef {
        return {kind: 'write'};
    },
    /** Callers holding the named permission. */
    named(permission: string): RpcPermissionRef {
        return {kind: 'named', permission};
    },
    /** The CRUD rule of a component, on the item the params name. */
    crud(
        component: ComponentName,
        action: CrudAction,
        itemIdField?: string
    ): RpcPermissionRef {
        return {kind: 'crud', component, action, itemIdField};
    },
    /** The CRUD rule of a component as a whole: no item is asked about, even when the params name one. */
    crudComponent(
        component: ComponentName,
        action: CrudAction
    ): RpcPermissionRef {
        return {kind: 'crud', component, action, componentLevel: true};
    },
    /** The answer of one method of a provider. */
    check<O extends object>(
        owner: Type<O>,
        check: CheckName<O>
    ): RpcPermissionRef {
        return {kind: 'check', owner, check};
    }
} as const;

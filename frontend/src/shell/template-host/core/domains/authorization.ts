// Personas and scoped assignments. Fleet assignments are the only source of
// rights; Zitadel roles carry none.
//
// Fleet remains the authorization owner. This domain only exposes the typed
// contract; templates never resolve permissions or scopes themselves.

import {namespaceCaller} from '../namespace-caller';

import type {HostMethod, HostParams} from '../../generated/contract';
import type {FleetRpcAccess} from '../rpc-access';

type PersonaMethod = Extract<HostMethod, `persona.${string}`>;
type AssignmentMethod = Extract<HostMethod, `assignment.${string}`>;

export type FleetAuthorizationDomain = ReturnType<
    typeof createAuthorizationDomain
>;

export function createAuthorizationDomain(access: FleetRpcAccess) {
    const persona = namespaceCaller<PersonaMethod>(access);
    const assignment = namespaceCaller<AssignmentMethod>(access);

    return {
        personas: {
            list: (params: HostParams<'persona.list'> = {}) =>
                persona('persona.list', params)
        },
        assignments: {
            listForSubject: (params: HostParams<'assignment.listforsubject'>) =>
                assignment('assignment.listforsubject', params),
            listForPersona: (params: HostParams<'assignment.listforpersona'>) =>
                assignment('assignment.listforpersona', params),
            create: (params: HostParams<'assignment.create'>) =>
                assignment('assignment.create', params),
            delete: (params: HostParams<'assignment.delete'>) =>
                assignment('assignment.delete', params)
        }
    };
}

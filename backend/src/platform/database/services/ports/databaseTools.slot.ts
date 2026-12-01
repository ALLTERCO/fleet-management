// The slot behind the stored procedure bridge factory and the runtime privileges for the plain function file that boots the database; the database module fills it when Nest builds them.
import type {StoredProcedureBridgeFactory} from '../databasePostgresStoredProcedureBridge.service';
import type {DatabaseRuntimePrivileges} from '../databaseRuntimePrivileges.service';

/** The two services the boot function takes. */
export interface DatabaseTools {
    bridges: StoredProcedureBridgeFactory;
    privileges: DatabaseRuntimePrivileges;
}

const slot: {tools?: DatabaseTools} = {};

/** Holds the boot tools; reads throw while they are unset (before Nest built them). */
export const DatabaseToolsSlot = {
    setTools(tools: DatabaseTools | undefined): void {
        slot.tools = tools;
    },
    ready(): DatabaseTools {
        if (!slot.tools) {
            throw new Error('database_tools_not_ready');
        }
        return slot.tools;
    }
};

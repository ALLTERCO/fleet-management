// What each slot in services/ports holds. The slot files import nothing from the classes, so a class that calls its slot does not form an import cycle with it; the types are filled in here.

import type {JobsControl} from '../services/jobs/control';
import type {OrganizationModel} from '../services/organizationModel';
import type {RuntimeBootstrap} from '../services/runtimeBootstrap';

declare module '../services/ports/jobsControl.slot' {
    interface JobsControlSlot extends JobsControl {}
}

declare module '../services/ports/organizationModel.slot' {
    interface OrganizationModelSlot extends OrganizationModel {}
}

declare module '../services/ports/runtimeBootstrap.slot' {
    interface RuntimeBootstrapSlot extends RuntimeBootstrap {}
}

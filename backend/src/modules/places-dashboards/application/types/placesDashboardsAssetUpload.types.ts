import {type VisualAssetResourceKind} from '../services/uploadTickets';

export interface VisualAssetTicketPayload {
    resourceKind: VisualAssetResourceKind;
    resourceId: string;
}

/** What the write acts on, resolved by the caller; a bare hex id tells an operator nothing */
export interface WriteTarget {
    name?: string;
    location?: string;
    online?: boolean;
    /** Every device a bulk action would touch; one prompt is safer only if the list is visible */
    devices?: {externalId: string; name?: string}[];
}

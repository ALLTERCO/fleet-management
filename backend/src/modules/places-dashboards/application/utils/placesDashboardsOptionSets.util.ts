import type {ExtensibleOptionSetKey} from '../types/placesDashboardsOptionSets.types';

/** Safe shape for free-form / custom-added enum values. */
const ENUM_VALUE_RE = /^[A-Za-z0-9][A-Za-z0-9 \-_./]{0,63}$/;

export function isValidEnumValue(value: string): boolean {
    return ENUM_VALUE_RE.test(value);
}

export const ENV_KEY: Record<ExtensibleOptionSetKey, string> = {
    siteType: 'FM_LOCATION_SITE_TYPES',
    buildingType: 'FM_LOCATION_BUILDING_TYPES',
    roomType: 'FM_LOCATION_ROOM_TYPES',
    operationalTier: 'FM_LOCATION_OPERATIONAL_TIERS',
    complianceTag: 'FM_LOCATION_COMPLIANCE_TAGS',
    accessProcedure: 'FM_LOCATION_ACCESS_PROCEDURES',
    regulatoryZone: 'FM_LOCATION_REGULATORY_ZONES',
    energyCertification: 'FM_LOCATION_ENERGY_CERTIFICATIONS',
    contactRole: 'FM_LOCATION_CONTACT_ROLES'
};

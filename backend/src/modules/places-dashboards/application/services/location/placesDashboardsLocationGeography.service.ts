import {
    LocationBackfillGeographyParamsDto,
    LocationBackfillGeoParamsDto,
    LocationListCountriesParamsDto,
    LocationListRegionsParamsDto,
    LocationReverseGeocodeParamsDto,
    LocationSearchPlacesParamsDto
} from '@contracts/location.params.dto';
import {IdentityAccessFacade} from '@modules/identity-access/public/facade/identityAccess.facade';
import {Injectable} from '@nestjs/common';
import {requireOrganizationId} from '@platform/rpc/scope';
import {getLogger} from '@platform/shared/services/logging/logger';
import {errorMessageOf} from '@platform/shared/utils/errors/errorFields';

import {LocationRow} from '../../types/placesDashboardsLocation.types';
import {DEFAULT_BATCH_SIZE} from '../../utils/placesDashboardsGeoBackfill.util';
import {DEFAULT_GEOGRAPHY_BATCH_SIZE} from '../../utils/placesDashboardsGeographyAncestors.util';
import {GeoReference} from '../geocoding/geocoding';
import {PlaceSearch} from '../geocoding/placeSearch';
import {ReverseGeocoder} from '../geocoding/reverseGeocoder';
import {PlacesDashboardsDeviceEventsService} from '../placesDashboardsDeviceEvents.service';
import {GeoBackfill} from './geoBackfill';
import {GeographyAncestors} from './geographyAncestors';
import {PlacesDashboardsLocationAccessService} from './placesDashboardsLocationAccess.service';

import type {Caller} from '@platform/rpc/Caller';
import type {
    CreatedAncestor,
    GeographyAddress
} from '../../types/placesDashboardsGeographyAncestors.types';

/** What PlacesDashboardsLocationGeographyService offers its takers. */
interface PlacesDashboardsLocationGeographyServiceContract
    extends Pick<
        PlacesDashboardsLocationGeographyService,
        | 'searchPlaces'
        | 'reverseGeocode'
        | 'listCountries'
        | 'listRegions'
        | 'backfillGeo'
        | 'backfillGeography'
        | 'ensureGeographyTree'
    > {}

@Injectable()
export class PlacesDashboardsLocationGeographyService
    implements PlacesDashboardsLocationGeographyServiceContract
{
    private readonly logger = getLogger('Component location');

    public constructor(
        private readonly identityAccess: IdentityAccessFacade,
        private readonly geoReference: GeoReference,
        private readonly placeSearch: PlaceSearch,
        private readonly reverseGeocoder: ReverseGeocoder,
        private readonly geoBackfill: GeoBackfill,
        private readonly geographyAncestors: GeographyAncestors,
        private readonly access: PlacesDashboardsLocationAccessService,
        private readonly events: PlacesDashboardsDeviceEventsService
    ) {}

    public async searchPlaces(p: LocationSearchPlacesParamsDto) {
        return await this.placeSearch.searchPlaces({
            query: p.query,
            biasCountryCode: p.biasCountryCode ?? null,
            limit: p.limit ?? 5,
            precision: p.precision
        });
    }

    public async reverseGeocode(p: LocationReverseGeocodeParamsDto) {
        return await this.reverseGeocoder.reverseGeocode(p);
    }

    public async listCountries(_params: LocationListCountriesParamsDto) {
        const countries =
            this.geoReference.cachedCountries() ??
            (await this.geoReference.loadCountries());
        return {countries};
    }

    public async listRegions(p: LocationListRegionsParamsDto) {
        const code = p.countryCode.toUpperCase();
        const cached = this.geoReference.cachedRegionsFor(code);
        if (cached !== null) return {regions: cached};
        // Cache miss means the import has not run or the country has no regions; re-query
        const all = await this.geoReference.loadRegionsByCountry();
        return {regions: all.get(code) ?? []};
    }

    public async backfillGeo(p: LocationBackfillGeoParamsDto, sender: Caller) {
        const organizationId = requireOrganizationId(sender, {
            organizationId: p.organizationId
        });
        return await this.geoBackfill.backfillGeoBatch({
            organizationId,
            batchSize: p.batchSize ?? DEFAULT_BATCH_SIZE,
            forceRefresh: p.forceRefresh ?? false
        });
    }

    public async backfillGeography(
        p: LocationBackfillGeographyParamsDto,
        sender: Caller
    ) {
        const organizationId = requireOrganizationId(sender, {
            organizationId: p.organizationId
        });
        // Country nodes land at the root, so a tree-scoped grant is not enough.
        await this.access.assertMayAttachTo(sender, 'create', null);
        const result = await this.geographyAncestors.backfillGeographyBatch({
            organizationId,
            batchSize: p.batchSize ?? DEFAULT_GEOGRAPHY_BATCH_SIZE,
            afterId: p.afterId ?? 0
        });
        this.announceAncestors(organizationId, result.createdAncestors);
        return result.summary;
    }

    // The tree is built after the write; a geography failure is logged, save still succeeds
    public async ensureGeographyTree(
        sender: Caller,
        row: LocationRow
    ): Promise<LocationRow> {
        if (row.parent_location_id !== null || !row.address) return row;
        // Country nodes land at the root, so a tree-scoped grant is not enough.
        if (
            !(await this.identityAccess.hasTenantWideComponentPermission(
                sender,
                'locations',
                'create'
            ))
        ) {
            return row;
        }
        try {
            const result =
                await this.geographyAncestors.ensureGeographyAncestors({
                    organizationId: row.organization_id,
                    id: row.id,
                    kind: row.kind,
                    parentLocationId: row.parent_location_id,
                    address: row.address as GeographyAddress
                });
            this.announceAncestors(
                row.organization_id,
                result.createdAncestors
            );
            if (result.parentLocationId === null) return row;
            return {...row, parent_location_id: result.parentLocationId};
        } catch (err: unknown) {
            this.logger.warn('geography ancestors failed', {
                locationId: row.id,
                organizationId: row.organization_id,
                error: errorMessageOf(err)
            });
            return row;
        }
    }

    private announceAncestors(
        orgId: string,
        created: readonly CreatedAncestor[]
    ) {
        if (created.length === 0) return;
        this.events.invalidateOrganizationAccess(orgId);
        for (const node of created) {
            this.events.emitLocationCreated(node.id, node.name, orgId);
        }
    }
}

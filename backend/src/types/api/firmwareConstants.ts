// Firmware literals the frontend imports at runtime; kept free of TypeBox so
// the frontend bundle does not load it.

/**
 * Resource type label emitted in `data.details.resourceType` when a
 * `Firmware.*Library` method raises `ResourceNotFound`. Frontend
 * consumers match on this to drive UI behavior (e.g. pruning stale
 * rows). Centralized here so backend throw-sites and frontend
 * check-sites share one literal.
 */
export const FIRMWARE_LIBRARY_ITEM_RESOURCE_TYPE = 'firmware_library_item';

/**
 * Canonical pattern for library-item IDs. Single source of truth for both
 * the JSON-schema `pattern` field and the runtime regex check performed
 * inside the RPC handlers.
 */
export const FIRMWARE_LIBRARY_ID_PATTERN = '^[\\w.-]+$';
export const FIRMWARE_LIBRARY_ID_REGEX = new RegExp(
    FIRMWARE_LIBRARY_ID_PATTERN
);

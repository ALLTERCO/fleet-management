// DOMPurify (SVG profile), server-side via jsdom. The worker thread builds
// one instance; the main thread never loads a DOM.

import createDOMPurify, {type DOMPurify, type WindowLike} from 'dompurify';
import {JSDOM} from 'jsdom';

import RpcError from '../rpc/types/RpcError';
import {SVG_MAX_BYTES, SVG_REJECT_TOO_LARGE} from './utils/svgLimits';

const SVG_PROFILE = {USE_PROFILES: {svg: true, svgFilters: true}};

const ELEMENT_NODE = 1;

// DOMPurify drops every attribute in an unknown namespace, so an uploaded
// Inkscape plan would lose the layer identity the floor-plan reader needs
// (which group is "Base", which is "Devices"). Mirror those attributes onto
// data-* names, which the SVG profile keeps.
const LAYER_ATTRIBUTE_MIRRORS: ReadonlyArray<{from: string; to: string}> = [
    {from: 'inkscape:label', to: 'data-layer'},
    {from: 'inkscape:groupmode', to: 'data-groupmode'}
];

export class SvgSanitizer {
    private readonly purify: DOMPurify;

    public constructor() {
        const window: unknown = new JSDOM('').window;
        this.purify = createDOMPurify(window as WindowLike);
        // beforeSanitizeAttributes, not after: the mirrored value must still pass
        // through DOMPurify's own attribute validation.
        this.purify.addHook('beforeSanitizeAttributes', (node) => {
            // DOMPurify calls this hook with text nodes too, despite the Element type.
            if (node.nodeType !== ELEMENT_NODE) return;
            for (const mirror of LAYER_ATTRIBUTE_MIRRORS) {
                const value = node.getAttribute(mirror.from);
                if (value) node.setAttribute(mirror.to, value);
            }
        });
    }

    public sanitize(
        bytes: Buffer,
        maxBytes: number = SVG_MAX_BYTES.media
    ): Buffer {
        if (bytes.length > maxBytes) {
            throw RpcError.Domain('ValidationFailed', {
                message: 'SVG file is too large',
                field: 'file',
                details: {
                    reason: SVG_REJECT_TOO_LARGE,
                    sizeBytes: bytes.length,
                    maxBytes
                }
            });
        }
        const dirty = bytes.toString('utf8');
        const clean = this.purify.sanitize(dirty, SVG_PROFILE);
        return Buffer.from(clean, 'utf8');
    }
}

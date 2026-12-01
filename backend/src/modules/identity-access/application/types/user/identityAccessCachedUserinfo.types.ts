// One cached userinfo response. Its own file so the cache helpers and the cache holder do not import each other.
export interface CachedUserinfo {
    data: Record<string, unknown>;
    fetchedAt: number;
}

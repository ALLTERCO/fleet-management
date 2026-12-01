// List fns emit COUNT(*) OVER() AS total_count on every row.
export type Counted<T> = T & {total_count?: number};

export interface TagAggregationSql {
    /** Column holding the tag, e.g. `s.tag`. */
    tag: string;
    sum: string;
    min: string;
    max: string;
    mean: string;
}

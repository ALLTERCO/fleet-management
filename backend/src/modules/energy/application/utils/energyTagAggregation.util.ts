export function tagListSql(tags: Iterable<string>): string {
    return [...tags].map((tag) => `'${tag}'`).join(',');
}

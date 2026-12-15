export function matchesPartialNameSearch(
    searchableValues: readonly (string | undefined)[],
    query: string
): boolean {
    const normalizedQuery = normalizeSearchText(query);
    if (!normalizedQuery) {
        return true;
    }

    const normalizedValues = searchableValues
        .map((value) => normalizeSearchText(value))
        .filter((value) => value.length > 0);
    if (normalizedValues.length === 0) {
        return false;
    }

    return normalizedQuery
        .split(/\s+/)
        .filter(Boolean)
        .every((term) => normalizedValues.some((value) => value.includes(term)));
}

function normalizeSearchText(value: string | undefined): string {
    return (value ?? '')
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

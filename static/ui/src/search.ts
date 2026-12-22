/** Whether the texts contain every word of the search box, ignoring case; an empty search matches. */
export function matchesQuery(query: string, ...texts: readonly string[]): boolean {
  const words = query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w !== '');
  const haystack = texts.join(' ').toLowerCase();
  return words.every((w) => haystack.includes(w));
}

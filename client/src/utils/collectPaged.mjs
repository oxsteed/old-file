// Existing list endpoints retain array response compatibility. Read through
// their stable pages and deduplicate rows that move during a refresh.
export async function collectPaged(fetchPage, extract, limit = 50) {
  const rows = new Map();
  for (let offset = 0;;offset += limit) {
    const page = extract(await fetchPage({limit,offset}));
    if (!Array.isArray(page)) throw Error('Invalid paginated response');
    let added = 0;
    for (const item of page) {
      if (item?.id == null) throw Error('Missing record identity');
      if (!rows.has(String(item.id))) added++;
      rows.set(String(item.id),item);
    }
    if (page.length < limit) return [...rows.values()];
    if (!added) throw Error('Pagination made no progress');
  }
}

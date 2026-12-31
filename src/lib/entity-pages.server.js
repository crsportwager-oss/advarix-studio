// Reading many records a page at a time. Server only.

/** Every record matching `query`, newest first, a page at a time, up to `max`. Returns the records and whether there were more. */
export async function readAll(entity, query, sort, max = 5000) {
  const out = [];
  let cursor = null;
  for (let pages = 0, most = Math.ceil(max / 200) + 1; pages < most && out.length < max; pages += 1) {
    const page = await entity.filter(query, { sort, limit: Math.min(200, max - out.length), cursor });
    if (Array.isArray(page)) { out.push(...page); return { items: out.slice(0, max), more: page.length > max }; }
    out.push(...(page.items ?? []));
    if (!page.has_more || !page.next_cursor) return { items: out.slice(0, max), more: false };
    cursor = page.next_cursor;
  }
  return { items: out.slice(0, max), more: true };
}

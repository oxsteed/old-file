// Existing list endpoints retain array response compatibility. Read through
// their stable pages and deduplicate rows that move during a refresh.
export async function collectPaged(fetchPage, extract, limit = 50, {keyset=false, sort} = {}) {
  const rows = new Map();
  let cursor = '';
  for (let offset = 0;;offset += limit) {
    const page = extract(await fetchPage({limit,offset,...(keyset?{cursor}: {})}));
    if (!Array.isArray(page)) throw Error('Invalid paginated response');
    let added = 0;
    for (const item of page) {
      if (item?.id == null) throw Error('Missing record identity');
      if (!rows.has(String(item.id))) added++;
      rows.set(String(item.id),item);
    }
    if (page.length < limit) return sort ? [...rows.values()].sort(sort) : [...rows.values()];
    if (!added) throw Error('Pagination made no progress');
    if(keyset) { const next=String(page.at(-1).id); if(next===cursor)throw Error('Pagination cursor did not advance'); cursor=next; }
  }
}

export const newestCreatedFirst=(a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)||String(b.id).localeCompare(String(a.id),'en',{numeric:true});
export const newestCareerActivityFirst=(a,b)=>{const activity=x=>Math.max(Date.parse(x.updated_at)||0,Date.parse(x.created_at)||0,...(x.offers||[]).map(o=>Date.parse(o.created_at)||0));return activity(b)-activity(a)||newestCreatedFirst(a,b);};

// UTC is explicit in the form and in both copies of the handoff.
export function windowText({starts_at,ends_at}){
  const minute=v=>new Date(v).toISOString().slice(0,16).replace('T',' ');
  return minute(starts_at)+' – '+minute(ends_at)+' UTC';
}

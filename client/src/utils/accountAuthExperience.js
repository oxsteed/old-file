// Presentation-only normalization for explicitly entered numeric codes.
// Server authentication, attempts, consent and token verification remain
// authoritative. Arabic-Indic, Persian and fullwidth digits are decimal.
export function asciiDigits(value) {
  return String(value ?? '').replace(/[\u0660-\u0669\u06f0-\u06f9\uff10-\uff19]/g,digit=>{
    const code=digit.charCodeAt(0);
    const origin=code>=0xff10?0xff10:code>=0x06f0?0x06f0:0x0660;
    return String(code-origin);
  });
}

export function cleanOtp(value) { return asciiDigits(value).replace(/[^0-9]/g,'').slice(0,6); }
export function cleanMfa(value,method) {
  if(method==='backup')return asciiDigits(value).replace(/[^0-9a-f]/gi,'').slice(0,8);
  return cleanOtp(value);
}
export function validMfa(value,method) { return method==='backup'?/^[0-9a-f]{8}$/i.test(value):/^\d{6}$/.test(value); }

export const PENDING_TEAM_CODE_KEY='oxs:vortexCodeResume:v1';
const CODE_TTL=15*60*1000;
export function stashPendingTeamCode(code,storage,now=Date.now()) {
  try {
    // Store only for the explicit sign-in handoff, never in localStorage.
    const value=String(code||'').trim();
    if(!value||value.length>32)return false;
    (storage??sessionStorage).setItem(PENDING_TEAM_CODE_KEY,JSON.stringify({code:value,expires:now+CODE_TTL}));
    return true;
  } catch { return false; }
}
export function consumePendingTeamCode(storage,now=Date.now()) {
  try {
    const target=storage??sessionStorage;
    const raw=target.getItem(PENDING_TEAM_CODE_KEY);
    target.removeItem(PENDING_TEAM_CODE_KEY);
    const data=JSON.parse(raw||'null');
    return data?.expires>now&&typeof data.code==='string'&&data.code.trim()&&data.code.length<=32?data.code:'';
  } catch { return ''; }
}

// Do not let the outgoing auth page's Footer consume a user's explicit
// join-team handoff during the short interval before login navigation.
export function hasPendingTeamHandoff(storage) {
  try {
    const target=storage??sessionStorage;
    return Boolean(target.getItem('oxs:openJoinTeam')||target.getItem('oxs:vortexToken'));
  } catch { return false; }
}

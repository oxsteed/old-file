import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import BusinessWorkspaceDialog from '../BusinessWorkspaceDialog';
import '../../../styles/BusinessTeamSecondary.css';
import SectionLoadError from '../../SectionLoadError';
import { formatDate } from '../../../lib/format';

const RoleTemplates = lazy(() => import('../RoleTemplates'));

export default function BusinessTeamWorkspace({
  members, invitations, managedBiz,
  vortexTokens, tokenForm, accessCodes, accessCodeForm,
  onTokenFormChange, onAccessCodeFormChange,
  onGenerateToken, generatingToken, onCreateAccessCode, generatingAccessCode,
  onRevokeToken, onRevokeAccessCode, onRotateAccessCode,
  showVortexAccess = false,
  onInvite, onOpenHiring, businessId,
  onRevoke, onResend, onExpireInvite, offboardingRecords = [], onRehire, onApproveRehire,
  lastOffboarding = null,
  onAccept, onDecline, onApprove, onDeny, onChangeRole,
  isOwner = false, canEditPermissions = false, onEditPermissions,
  rosterScope = 'unknown', currentRole = isOwner ? 'owner' : 'manager', canInvite = isOwner, canRemove = isOwner, canAssignRoles = isOwner,
  showOnceCode, onDismissShowOnceCode,
  teamSectionErrors = {}, onRetryTeam,
}) {
  const { t } = useTranslation();
  const roleLabel = (role) => {
    if (role === 'manager') return t('businessHub.roleManager');
    if (role === 'representative') return t('businessHub.roleRepresentative');
    if (role === 'employee') return t('businessHub.roleEmployee');
    if (role === 'support_agent') return t('businessHub.roleSupportAgent');
    return role;
  };

  const allScope=rosterScope==='all';
  const ranks={owner:5,manager:4,representative:3,support_agent:2,employee:1};
  const lower=m=>Boolean(ranks[currentRole] > ranks[m.role]);
  const inviteAllowed=allScope&&canInvite;
  const removalAllowed=m=>allScope&&canRemove&&lower(m);
  const editAllowed=m=>allScope&&canEditPermissions&&lower(m);
  const [query,setQuery]=useState('');
  const [statusFilter,setStatusFilter]=useState('');
  const [storeFilter,setStoreFilter]=useState('');
  const stores=[...new Map(members.flatMap(m=>m.locations||[]).map(l=>[String(l.id),l])).values()];
  const visibleMembers=members.filter(m=>(!statusFilter||m.status===statusFilter)&&(!storeFilter||(m.locations||[]).some(l=>String(l.id)===storeFilter))&&[m.first_name,m.last_name,m.member_email,m.invite_email,m.company_name].filter(Boolean).join(' ').toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()));
  const [copiedTokenId, setCopiedTokenId] = useState(null);
  const [copiedAccessCodeId, setCopiedAccessCodeId] = useState(null);

  function copyToken(token, tokenId, kind = 'legacy') {
    navigator.clipboard.writeText(token).then(() => {
      if (kind === 'access') {
        setCopiedAccessCodeId(tokenId);
        setTimeout(() => setCopiedAccessCodeId(prev => prev === tokenId ? null : prev), 1500);
        return;
      }
      setCopiedTokenId(tokenId);
      setTimeout(() => setCopiedTokenId(prev => prev === tokenId ? null : prev), 1500);
    }).catch(() => toast.error(t('common.failed')));
  }

  const STATUS_COLOR = { active: '#4ade80', used: '#94a3b8', expired: '#f97316', revoked: '#ef4444' };

  const vortexStatusLabel = (status) => {
    const map = {
      active: t('businessHub.vortexStatusActive'),
      used: t('businessHub.vortexStatusUsed'),
      expired: t('businessHub.vortexStatusExpired'),
      revoked: t('businessHub.vortexStatusRevoked'),
    };
    return map[status] || (status ? status.charAt(0).toUpperCase() + status.slice(1) : '');
  };

  return (
    <div className="bh-team">
      {Object.entries(teamSectionErrors).some(([key, failed]) => failed && (!showVortexAccess || !['tokens','codes'].includes(key))) && (
        <SectionLoadError compact onRetry={onRetryTeam} />
      )}
      {/* ── Members of the currently selected business ─────────────────── */}
      <div className="bh-team-section">
        <div className="bh-team-heading-row">
          <h3 className="bh-team-heading">{t('businessHub.teamMembersSection')}</h3>
          <div className="bh-team-heading-actions" style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {onOpenHiring && (
              <button className="bh-btn" onClick={onOpenHiring} data-track="ui.83b215c0c9.77">{t('businessHub.openHiring')}</button>
            )}
            {businessId && (
              <Link className="bh-btn" to={`/business/${businessId}/careers`}>{t('businessHub.viewPublicCareers')}</Link>
            )}
            {inviteAllowed && <button className="bh-btn primary" onClick={onInvite} data-track="ui.83b215c0c9.78">{t('businessHub.btnInvite')}</button>}
          </div>
        </div>
        {onOpenHiring && (
          <p className="bh-team-vortex-desc">{t('businessHub.hiringHint')}</p>
        )}

        <div className="bh-team-heading-actions" style={{display:'flex',flexWrap:'wrap',gap:'.5rem',marginBlockEnd:'1rem'}}>
          <input className="bh-select" type="search" aria-label={t('businessHub.colNameEmail')} placeholder={t('businessHub.colNameEmail')} value={query} onChange={e=>setQuery(e.target.value)}/>
          <select className="bh-select" aria-label={t('businessHub.colStatus')} value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="">{t('businessHub.people.allStatuses')}</option><option value="active">{t('businessHub.statusActive')}</option><option value="pending">{t('businessHub.statusInviteSent')}</option></select>
          {stores.length>0&&<select className="bh-select" aria-label={t('businessHub.people.store')} value={storeFilter} onChange={e=>setStoreFilter(e.target.value)}><option value="">{t('businessHub.people.allStores')}</option>{stores.map(l=><option key={l.id} value={l.id}>{l.name}</option>)}</select>}
        </div>
        {rosterScope==='assigned'&&<p>{t('businessHub.people.assignedRoster')}</p>}
        {visibleMembers.length === 0 ? (
          <div className="bh-empty" style={{ padding: '2rem 0' }}>
            <p>{t(members.length ? 'businessHub.people.noMatchingMembers' : 'businessHub.noTeamYet')}</p>
          </div>
        ) : (
          <div className="bh-table-wrap" tabIndex="0" role="region" aria-label={t('businessHub.teamMembersSection')}>
          <table className="bh-team-table">
            <thead>
              <tr>
                <th>{t('businessHub.colNameEmail')}</th>
                <th>{t('businessHub.colRole')}</th>
                <th>{t('businessHub.colStatus')}</th>
                <th>{t('businessHub.colSince')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {visibleMembers.map(m => (
                <tr key={m.id}>
                  <td data-label={t("businessHub.colNameEmail")}>
                    <div className="bh-team-member-name">
                      {m.first_name ? `${m.first_name} ${m.last_name}` : '-'}
                    </div>
                    <div className="bh-team-member-email">{m.member_email || m.invite_email}</div>
                    {(m.locations||[]).length>0&&<div className="bh-team-member-email">{m.locations.map(l=>l.name).join(' · ')}</div>}
                    {m.member_type === 'subcontractor' && (
                      <div className="bh-team-member-email">{t('businessHub.subcontractorBadge')}{m.company_name ? ` · ${m.company_name}` : ''}</div>
                    )}
                  </td>
                  <td data-label={t("businessHub.colRole")}>
                    {allScope && isOwner && canAssignRoles && m.status === 'active' ? (
                      <select
                        className="bh-select"
                        value={m.role}
                        aria-label={t('businessHub.colRole')}
                        onChange={e => onChangeRole(m, e.target.value)}
                      >
                        <option value="employee">{t('businessHub.roleEmployee')}</option>
                        <option value="representative">{t('businessHub.roleRepresentative')}</option>
                        <option value="manager">{t('businessHub.roleManager')}</option>
                        <option value="support_agent">{t('businessHub.roleSupportAgent')}</option>
                      </select>
                    ) : (
                      <span className={`bh-role-badge bh-role-${m.role}`}>{roleLabel(m.role)}</span>
                    )}
                  </td>
                  <td data-label={t("businessHub.colStatus")}>
                    <span className={`bh-status-badge bh-status-${m.status}`}>
                      {m.status === 'pending'
                        ? (m.via_access_code || (m.rehire_owner_approval_required && !m.rehire_owner_approved_at) ? t('businessHub.statusAwaitingApproval') : t('businessHub.statusInviteSent'))
                        : m.status==='active'?t('businessHub.statusActive'):'—'}
                    </span>
                  </td>
                  <td data-label={t("businessHub.colSince")} style={{ fontSize: '0.82rem', color: 'var(--muted-text)' }}>
                    {formatDate(m.accepted_at || m.invited_at, { month: 'short', day: 'numeric', year: 'numeric' })}
                    {m.status === 'pending' && m.expires_at && (
                      <div>{t('businessHub.inviteExpires', { date: formatDate(m.expires_at, { month: 'short', day: 'numeric', year: 'numeric' }) })}</div>
                    )}
                  </td>
                  <td className="bh-team-row-actions">
                    {m.status==='pending' ? (
                      <div className="bh-team-heading-actions" style={{display:'flex',flexWrap:'wrap',gap:'.4rem'}}>
                        {m.rehire_owner_approval_required && !m.rehire_owner_approved_at && isOwner && inviteAllowed && <button className="bh-btn primary sm" onClick={()=>onApproveRehire(m)} data-track="ui.83b215c0c9.123">{t('businessHub.btnApproveRehire')}</button>}
                        {m.via_access_code ? (showVortexAccess && allScope && lower(m) && <>
                          {(canInvite||canAssignRoles) && <button className="bh-btn primary" onClick={()=>onApprove(m)} data-track="ui.83b215c0c9.79">{t('businessHub.btnApprove')}</button>}
                          {(canInvite||canRemove) && <button className="bh-btn bh-btn-danger-sm" onClick={()=>onDeny(m)} data-track="ui.83b215c0c9.80">{t('businessHub.btnDeny')}</button>}
                        </>) : <>
                          {inviteAllowed&&lower(m)&&<><button className="bh-btn" onClick={()=>onResend(m)} data-track="ui.83b215c0c9.103">{t('businessHub.btnResendInvite')}</button>
                          <button className="bh-btn" onClick={()=>onExpireInvite(m)} data-track="ui.83b215c0c9.108">{t('businessHub.btnExpireInvite')}</button></>}
                          {removalAllowed(m)&&<button className="bh-btn bh-btn-danger-sm" onClick={()=>onRevoke(m)} data-track="ui.83b215c0c9.104">{t('businessHub.btnCancelInvite')}</button>}
                        </>}
                      </div>
                    ) : m.status==='active' ? (
                      <div style={{display:'flex',gap:'.4rem',flexWrap:'wrap'}}>
                        {editAllowed(m)&&<button className="bh-btn" onClick={()=>onEditPermissions(m)} data-track="ui.83b215c0c9.106">{t('businessHub.btnPermissions')}</button>}
                        {removalAllowed(m)&&<button className="bh-btn bh-btn-danger-sm" onClick={()=>onRevoke(m)} data-track="ui.83b215c0c9.82">{t('businessHub.btnRemoveMember')}</button>}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}

        {/* S-11: offboarding history + rehire. Only people with a user
            account can be rehired; the record shows what was reassigned
            and how long history must be kept. */}
        {allScope && offboardingRecords.length > 0 && (
          <>
          {lastOffboarding?.offboarding && (
            <div role="status" className="rounded-xl border border-[color:var(--border-color)] bg-[color:var(--card-bg)] p-4 mt-8">
              <p className="text-sm">
                {t('businessHub.offboardingRemovedSummary', {
                  name: lastOffboarding.name,
                  tasks: lastOffboarding.offboarding.teamTasksReassigned ?? 0,
                  bookings: lastOffboarding.offboarding.bookingsReassigned ?? 0,
                  appointments: lastOffboarding.offboarding.appointmentsReassigned ?? 0,
                  jobs: lastOffboarding.offboarding.jobsReassigned ?? 0,
                })}
              </p>
              <p className="text-sm mt-1">
                <a href="#offboarding-history" className="underline" data-track="ui.83b215c0c9.116">{t('businessHub.offboardingViewHistory')}</a>
              </p>
            </div>
          )}
          <div id="offboarding-history" className="mt-8">
            <h4 className="bh-section-title">{t('businessHub.offboardingTitle')}</h4>
            <p style={{ fontSize: '0.82rem', color: 'var(--muted-text)', marginBottom: '0.75rem' }}>
              {t('businessHub.offboardingSubtitle')}
            </p>
            <div className="bh-table-wrap">
              <table className="bh-team-table">
                <thead>
                  <tr>
                    <th>{t('businessHub.colNameEmail')}</th>
                    <th>{t('businessHub.offboardingRemoved')}</th>
                    <th>{t('businessHub.offboardingReassigned')}</th>
                    <th>{t('businessHub.offboardingRetainUntil')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {offboardingRecords.map(r => (
                    <tr key={r.id}>
                      <td data-label={t("businessHub.colNameEmail")}>
                        <div className="bh-team-member-name">{r.user_name || '-'}</div>
                        <div className="bh-team-member-email">{r.user_email || ''}</div>
                        {r.reason && <div style={{ fontSize: '0.75rem', color: 'var(--muted-text)' }}>{r.reason}</div>}
                      </td>
                      <td data-label={t("businessHub.offboardingRemoved")} style={{ fontSize: '0.82rem' }}>
                        {formatDate(r.removed_at, { month: 'short', day: 'numeric', year: 'numeric' })}
                        {r.rehired_at && <div style={{ color: '#4ade80' }}>{t('businessHub.offboardingRehired')}</div>}
                      </td>
                      <td data-label={t("businessHub.offboardingReassigned")} style={{ fontSize: '0.82rem' }}>
                        {t('businessHub.offboardingReassignedDetail', {
                          tasks: (r.crew_tasks_reassigned || 0) + (r.corrective_actions_reassigned || 0),
                          pins: r.pins_deactivated || 0,
                        })}
                      </td>
                      <td data-label={t("businessHub.offboardingRetainUntil")} style={{ fontSize: '0.82rem' }}>
                        {formatDate(r.retain_until, { month: 'short', day: 'numeric', year: 'numeric' })}
                      </td>
                      <td className="bh-team-row-actions">
                        {r.rehired_membership_id && !r.rehired_at ? (
                          <span>
                            {t('businessHub.offboardingRehirePending')}
                          </span>
                        ) : inviteAllowed && !r.rehired_at && r.user_id && (
                          <button className="bh-btn" style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} onClick={() => onRehire(r)} data-track="ui.83b215c0c9.109">
                            {t('businessHub.btnRehire')}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          </>
        )}
      </div>
      {allScope && isOwner && businessId && <details className="bh-team-section bh-team-tools"><summary className="bh-details-summary">{t('businessRoleTemplates.title')}</summary><Suspense fallback={<p className="bh-team-secondary-state" role="status">{t('common.loading')}</p>}><RoleTemplates businessId={businessId}/></Suspense></details>}

      {/* ── Pending invitations received by the logged-in user ─────────── */}
      {invitations.length > 0 && (
        <div className="bh-team-section">
          <h3 className="bh-team-heading">{t('businessHub.pendingInvitations')}</h3>
          <div className="bh-team-invites">
            {invitations.map(inv => (
              <div key={inv.id} className="bh-team-invite-card">
                <div className="bh-team-invite-info">
                  <span className="bh-team-invite-biz">{inv.business_name}</span>
                  <span className="bh-team-invite-from">
                    {t('businessHub.inviteFromLabel', { first: inv.owner_first_name, last: inv.owner_last_name, role: roleLabel(inv.role) })}
                  </span>
                </div>
                <div className="bh-team-invite-actions">
                  <button className="bh-btn primary" onClick={() => onAccept(inv)} data-track="ui.83b215c0c9.65">{t('businessHub.btnAccept')}</button>
                  <button className="bh-btn" onClick={() => onDecline(inv)} data-track="ui.83b215c0c9.66">{t('businessHub.btnDecline')}</button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Businesses I manage as a representative / manager ──────────── */}
      {managedBiz.length > 0 && (
        <div className="bh-team-section">
          <h3 className="bh-team-heading">{t('businessHub.businessesIManage')}</h3>
          <div className="bh-team-managed">
            {managedBiz.map(b => (
              <div key={b.id} className="bh-team-managed-card">
                {b.logo_url
                  ? <img src={b.logo_url} alt="" className="bh-team-avatar" />
                  : <div className="bh-team-avatar bh-team-avatar-init">{b.business_name[0]}</div>
                }
                <div>
                  <p className="bh-team-managed-name">{b.business_name}</p>
                  <p className="bh-team-managed-role">{t('businessHub.managedRoleLabel', { role: roleLabel(b.role), first: b.owner_first_name, last: b.owner_last_name })}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showVortexAccess && allScope && canAssignRoles && (
        <>
          {/* ── New Vortex access codes for restaurant apps ─────────────────── */}
          <details className="bh-team-section bh-team-tools bh-vortex-method bh-vortex-method-new">
        <summary className="bh-details-summary">{t('businessHub.accessCodeSection')}</summary>
        <div className="bh-vortex-method-title-row">
          <div>
            <p className="bh-vortex-method-eyebrow">{t('businessHub.vortexNewMethodLabel')}</p>
            <h3 className="bh-team-heading">{t('businessHub.accessCodeSection')}</h3>
          </div>
          <span className="bh-vortex-method-pill">{t('businessHub.vortexRecommended')}</span>
        </div>
        <p className="bh-team-vortex-desc">
          {t('businessHub.accessCodeDesc')}
        </p>
        {teamSectionErrors.codes ? <SectionLoadError compact onRetry={onRetryTeam} /> : <>
        <div className="bh-team-vortex-gen">
          <select
            className="bh-select"
            value={accessCodeForm.role}
            aria-label={t('businessHub.colRole')}
            onChange={e => onAccessCodeFormChange({ role: e.target.value })}
          >
            <option value="employee">{t('businessHub.roleEmployee')}</option>
            <option value="manager">{t('businessHub.roleManager')}</option>
            <option value="representative">{t('businessHub.roleRepresentative')}</option>
            <option value="support_agent">{t('businessHub.roleSupportAgent')}</option>
          </select>
          <input
            className="bh-input bh-vortex-label-input"
            type="text"
            value={accessCodeForm.label}
            placeholder={t('businessHub.accessCodeLabelPlaceholder')}
            aria-label={t('businessHub.accessCodeLabelPlaceholder')}
            onChange={e => onAccessCodeFormChange({ label: e.target.value })}
          />
          <label className="bh-vortex-approval-toggle">
            <input
              type="checkbox"
              checked={accessCodeForm.requires_approval}
              onChange={e => onAccessCodeFormChange({ requires_approval: e.target.checked })} data-track="ui.83b215c0c9.67"
            />
            <span>{t('businessHub.accessCodeRequireApproval')}</span>
          </label>
          <input
            className="bh-input"
            type="number"
            min="1"
            value={accessCodeForm.max_uses}
            placeholder={t('businessHub.accessCodeMaxUsesPlaceholder')}
            aria-label={t('businessHub.accessCodeMaxUsesLabel')}
            onChange={e => onAccessCodeFormChange({ max_uses: e.target.value })}
          />
          <input
            className="bh-input"
            type="number"
            min="1"
            value={accessCodeForm.expires_in_days}
            placeholder={t('businessHub.accessCodeExpiresPlaceholder')}
            aria-label={t('businessHub.accessCodeExpiresLabel')}
            onChange={e => onAccessCodeFormChange({ expires_in_days: e.target.value })}
          />
          <button className="bh-btn primary" onClick={onCreateAccessCode} disabled={generatingAccessCode} data-track="ui.83b215c0c9.68">
            {generatingAccessCode ? t('businessHub.btnCreatingAccessCode') : t('businessHub.btnCreateAccessCode')}
          </button>
        </div>

        {accessCodes.length === 0 && <p className="bh-team-secondary-state">{t('common.noResults')}</p>}
        {accessCodes.length > 0 && (
          <div className="bh-vortex-tokens">
            {accessCodes.map(code => (
              <div key={code.id} className={`bh-vortex-token-row ${code.is_active ? 'bh-vortex-active' : 'bh-vortex-revoked'}`}>
                <div className="bh-vortex-token-info">
                  {code.code ? (
                    <code className="bh-vortex-code bh-vortex-code-strong">{code.code}</code>
                  ) : (
                    <code className="bh-vortex-code bh-vortex-code--hidden" title={t('businessHub.codeHiddenTitle')}>
                      ••••••••••
                    </code>
                  )}
                  <span className={`bh-role-badge bh-role-${code.role}`}>{roleLabel(code.role)}</span>
                  {code.label && <span className="bh-vortex-used-by">{code.label}</span>}
                  <span className="bh-vortex-status" style={{ color: code.is_active ? '#4ade80' : '#ef4444' }}>
                    {code.is_active ? t('businessHub.vortexStatusActive') : t('businessHub.vortexStatusRevoked')}
                  </span>
                  <span className="bh-vortex-expires">
                    {t('businessHub.accessCodeUses', { count: code.uses ?? 0 })}
                  </span>
                  {code.requires_approval && (
                    <span className="bh-vortex-approval-badge">{t('businessHub.accessCodeApprovalRequired')}</span>
                  )}
                </div>
                <div className="bh-vortex-token-actions">
                  {code.is_active && (
                    <>
                      {code.code && (
                        <button
                          className="bh-btn"
                          onClick={() => copyToken(code.code, code.id, 'access')}
                          style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} data-track="ui.83b215c0c9.69"
                        >
                          {copiedAccessCodeId === code.id ? t('businessHub.btnCopied') : t('businessHub.btnCopy')}
                        </button>
                      )}
                      <button
                        className="bh-btn"
                        onClick={() => onRotateAccessCode(code.id)}
                        style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} data-track="ui.83b215c0c9.70"
                      >
                        {t('businessHub.btnRotateCode')}
                      </button>
                      <button className="bh-btn bh-btn-danger-sm" onClick={() => onRevokeAccessCode(code.id)} data-track="ui.83b215c0c9.71">{t('businessHub.btnRevoke')}</button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        </>}
          </details>

          {/* ── Show-once: new/rotated code secret (never shown again) ──────── */}
          {showOnceCode && (
            <BusinessWorkspaceDialog title={t('businessHub.showOnceTitle')} onClose={onDismissShowOnceCode}>
                <p>{t('businessHub.showOnceDesc')}</p>
                <div className="bh-show-once-code-row">
                  <code className="bh-vortex-code bh-vortex-code-strong bh-show-once-code">{showOnceCode.code}</code>
                  <button
                    className="bh-btn primary"
                    onClick={() => {
                      navigator.clipboard.writeText(showOnceCode.code).then(() => {
                        toast.success(t('businessHub.btnCopied'));
                      }).catch(() => toast.error(t('common.sectionLoadFailed')));
                    }} data-track="ui.83b215c0c9.72"
                  >
                    {t('businessHub.btnCopy')}
                  </button>
                </div>
                {(showOnceCode.label || showOnceCode.role) && (
                  <p className="bh-show-once-meta">
                    {[showOnceCode.label, showOnceCode.role].filter(Boolean).join(' · ')}
                  </p>
                )}
                <div className="bh-modal-actions">
                  <button type="button" className="bh-btn primary" data-workspace-dialog-cancel data-track="ui.83b215c0c9.73">
                    {t('businessHub.showOnceDismiss')}
                  </button>
                </div>
            </BusinessWorkspaceDialog>
          )}

          {/* ── Legacy Vortex token generator ───────────────────────────────── */}
          <details className="bh-team-section bh-team-tools">
        <summary className="bh-details-summary">{t('businessHub.vortexSection')}</summary>
        <p className="bh-vortex-method-eyebrow">{t('businessHub.vortexLegacyMethodLabel')}</p>
        <h3 className="bh-team-heading">{t('businessHub.vortexSection')}</h3>
        <p className="bh-team-vortex-desc">
          {t('businessHub.vortexDesc')}
        </p>
        {teamSectionErrors.tokens ? <SectionLoadError compact onRetry={onRetryTeam} /> : <>
        <div className="bh-team-vortex-gen">
          <select
            className="bh-select"
            aria-label={t('businessHub.colRole')}
            value={tokenForm.role}
            onChange={e => onTokenFormChange({ role: e.target.value })}
          >
            <option value="representative">{t('businessHub.vortexRoleRepresentative')}</option>
            <option value="manager">{t('businessHub.vortexRoleManager')}</option>
          </select>
          <select
            className="bh-select"
            value={tokenForm.expires_in}
            aria-label={t('businessHub.accessCodeExpiresLabel')}
            onChange={e => onTokenFormChange({ expires_in: e.target.value })}
          >
            <option value="24h">{t('businessHub.vortexExpires24h')}</option>
            <option value="7d">{t('businessHub.vortexExpires7d')}</option>
            <option value="30d">{t('businessHub.vortexExpires30d')}</option>
            <option value="60d">{t('businessHub.vortexExpires60d')}</option>
          </select>
          <button className="bh-btn primary" onClick={onGenerateToken} disabled={generatingToken} data-track="ui.83b215c0c9.74">
            {generatingToken ? t('businessHub.btnGenerating') : t('businessHub.btnGenerateToken')}
          </button>
        </div>

        {vortexTokens.length === 0 && <p className="bh-team-secondary-state">{t('common.noResults')}</p>}
        {vortexTokens.length > 0 && (
          <div className="bh-vortex-tokens">
            {vortexTokens.map(tk => {
              const tokenStr = tk.token ?? null;
              const tokenHidden = tk.status === 'active' && tokenStr === null;
              const tokenPrefix = tokenStr ? tokenStr.slice(0, 16) : null;
              const rowKey = tk.id;

              return (
                <div key={rowKey} className={`bh-vortex-token-row bh-vortex-${tk.status}`}>
                  <div className="bh-vortex-token-info">
                    {tokenHidden ? (
                      <code className="bh-vortex-code bh-vortex-code--hidden" title={t('businessHub.tokenHiddenTitle')}>
                        ••••••••••••••••
                      </code>
                    ) : (
                      <code className="bh-vortex-code">{tokenPrefix}…</code>
                    )}
                    <span className="bh-role-badge bh-role-representative" style={{ marginLeft: '0.5rem' }}>{roleLabel(tk.role)}</span>
                    <span className="bh-vortex-status" style={{ color: STATUS_COLOR[tk.status] || 'inherit' }}>
                      {vortexStatusLabel(tk.status)}
                    </span>
                    {tk.status === 'used' && tk.used_by_first && (
                      <span className="bh-vortex-used-by">{t('businessHub.vortexUsedBy', { first: tk.used_by_first, last: tk.used_by_last })}</span>
                    )}
                    {tk.status === 'active' && (
                      <span className="bh-vortex-expires">{t('businessHub.vortexExpiresOn', { date: formatDate(tk.expires_at, { month: 'short', day: 'numeric', year: undefined }) })}</span>
                    )}
                    {tk.created_by_first && (
                      <span className="bh-vortex-creator" style={{ fontSize: '0.75rem', color: 'var(--muted-text)', marginLeft: '0.4rem' }}>
                        {t('businessHub.vortexCreatedBy', { first: tk.created_by_first, last: tk.created_by_last })}
                      </span>
                    )}
                  </div>
                  <div className="bh-vortex-token-actions">
                    {tk.status === 'active' && !tokenHidden && (
                      <>
                        <button
                          className="bh-btn"
                          onClick={() => copyToken(tokenStr, tk.id)}
                          style={{ fontSize: '0.78rem', padding: '0.25rem 0.6rem' }} data-track="ui.83b215c0c9.75"
                        >
                          {copiedTokenId === tk.id ? t('businessHub.btnCopied') : t('businessHub.btnCopy')}
                        </button>
                        <button className="bh-btn bh-btn-danger-sm" onClick={() => onRevokeToken(tk.id)} data-track="ui.83b215c0c9.76">{t('businessHub.btnRevoke')}</button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        </>}
          </details>
        </>
      )}

    </div>
  );
}

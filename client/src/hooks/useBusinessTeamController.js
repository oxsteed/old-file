import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import {
  inviteMember, revokeMember, resendMemberInvite, expireMemberInvite, listJobRoles,
  listOffboardingRecords, rehireMember, approveRehire,
  listMyInvitations, acceptInvitation, declineInvitation, listManagedBusinesses,
  listVortexTokens, generateVortexToken, revokeVortexToken,
} from '../api/businesses';
import {
  createAccessCode, listAccessCodes, revokeAccessCode, rotateAccessCode,
  approveMembership, denyMembership, removeMembership, getOffboardingPreview,
  changeMembershipRole, listMemberships,
} from '../api/vortex';
import { LAUNCH_VISIBILITY } from '../utils/launchScope';
import { currentAuthEpoch, isCurrentAuthEpoch } from '../api/authSessionEpoch';
import { ACCESS_CHANGED_EVENT } from './useAccessProjection';

// Roster and team action orchestration share one workspace scope. The page
// retains modal coordination with other rooms; grants and API payloads stay
// at their existing boundaries.
export default function useBusinessTeamController({
  bizId, workspaceScopeKey, t, form, setSaving, setFormErr, closeModal,
}) {
  const [jobRoles, setJobRoles] = useState([]);
  const [roleChange, setRoleChange] = useState(null);
  // team tab
  const [rosterScope, setRosterScope] = useState('unknown');
  const [members, setMembers]             = useState([]);
  const [permissionsMember, setPermissionsMember] = useState(null); // S-08 overrides editor
  const [membersLoading, setMembersLoading] = useState(false);
  const [membersRead,setMembersRead]=useState("idle");
  const [teamReadScope, setTeamReadScope] = useState(null);
  const teamReadLifecycle = useRef({ scopeKey: workspaceScopeKey, generation: 0, loadedScope: null });
  if (teamReadLifecycle.current.scopeKey !== workspaceScopeKey) {
    teamReadLifecycle.current = { scopeKey: workspaceScopeKey, generation: teamReadLifecycle.current.generation + 1, loadedScope: null };
  }
  useEffect(() => () => { teamReadLifecycle.current = { ...teamReadLifecycle.current, generation: teamReadLifecycle.current.generation + 1, loadedScope: null }; }, []);
  const teamReady = teamReadScope === workspaceScopeKey && membersRead === 'ready';
  const scopedMembers = teamReady ? members : [];

  const [invitations, setInvitations]     = useState([]);
  const [managedBiz, setManagedBiz]       = useState([]);
  // S-11: offboarding history + rehire.
  const [offboardingRecords, setOffboardingRecords] = useState([]);
  // 297 (G5-34): the summary of the removal just performed, shown
  // until the next team reload replaces it.
  const [lastOffboarding, setLastOffboarding] = useState(null);

  // vortex tokens
  const [vortexTokens, setVortexTokens]   = useState([]);
  const [tokenForm, setTokenForm]         = useState({ role: 'representative', expires_in: '7d' });
  const [generatingToken, setGeneratingToken] = useState(false);
  const [accessCodes, setAccessCodes]     = useState([]);
  // D-3000: secondary team reads fail named, never as empty lists.
  const [teamSectionErrors, setTeamSectionErrors] = useState({});
  const [accessCodeForm, setAccessCodeForm] = useState({ role: 'employee', label: '', requires_approval: true, max_uses: '', expires_in_days: '' });
  const [generatingAccessCode, setGeneratingAccessCode] = useState(false);
  const [showOnceCode, setShowOnceCode] = useState(null); // { code, label, role } — shown once after create/rotate
  const actionLocks = useRef(new Map());
  function beginSecondaryAction(channel) {
    const lifecycle = teamReadLifecycle.current;
    const epoch = currentAuthEpoch();
    if (!bizId || !teamReady || lifecycle.scopeKey !== workspaceScopeKey || lifecycle.loadedScope !== workspaceScopeKey || actionLocks.current.get(channel) === lifecycle) return null;
    actionLocks.current.set(channel, lifecycle);
    return {
      current: () => teamReadLifecycle.current === lifecycle && isCurrentAuthEpoch(epoch),
      finish: () => { if (actionLocks.current.get(channel) === lifecycle) actionLocks.current.delete(channel); },
    };
  }

  // A revocation/access refresh invalidates local sensitive presentation
  // immediately; re-read only through the existing Team retry/navigation.
  useEffect(() => {
    const invalidate = () => {
      const previous = teamReadLifecycle.current;
      teamReadLifecycle.current = { ...previous, generation: previous.generation + 1, loadedScope: null };
      setTeamReadScope(workspaceScopeKey); setMembersRead('error'); setMembersLoading(false);
      setPermissionsMember(null); setRoleChange(null); setShowOnceCode(null);
      setVortexTokens([]); setAccessCodes([]); setGeneratingToken(false); setGeneratingAccessCode(false);
    };
    window.addEventListener(ACCESS_CHANGED_EVENT, invalidate);
    return () => window.removeEventListener(ACCESS_CHANGED_EVENT, invalidate);
  }, [workspaceScopeKey]);

  const loadTeam = useCallback(async () => {
    if (!bizId || teamReadLifecycle.current.scopeKey !== workspaceScopeKey) return;
    const lifecycle = teamReadLifecycle.current;
    const generation = ++lifecycle.generation;
    const epoch=currentAuthEpoch();
    const current = () => teamReadLifecycle.current === lifecycle && lifecycle.generation === generation && isCurrentAuthEpoch(epoch);
    if (lifecycle.loadedScope !== workspaceScopeKey) {
      setMembers([]); setInvitations([]); setManagedBiz([]); setVortexTokens([]); setAccessCodes([]);
      setJobRoles([]); setOffboardingRecords([]); setTeamSectionErrors({});
      setLastOffboarding(null); setShowOnceCode(null); setPermissionsMember(null); setRoleChange(null);
      setGeneratingToken(false); setGeneratingAccessCode(false);
      setTokenForm({ role: 'representative', expires_in: '7d' });
      setAccessCodeForm({ role: 'employee', label: '', requires_approval: true, max_uses: '', expires_in_days: '' });
    }
    setTeamReadScope(workspaceScopeKey);
    setMembersLoading(true);setMembersRead("loading");
    try {
      // D-3000: each secondary read settles on its own. A failure keeps
      // the stale rows and raises a named section error with retry; it
      // never replaces tokens, codes, roles, or history with empty.
      const errors = {};
      const settle = (key, promise) => promise.catch(() => { errors[key] = true; return null; });
      const m=await listMemberships(bizId,{strict:true,withScope:true});
      if(!current())return;
      const allScope=m.scope==='all';
      const [inv, managed, tokens, codes, roles, offboarding] = await Promise.all([
        listMyInvitations({ strict: true }),
        settle('managed', listManagedBusinesses()),
        allScope && LAUNCH_VISIBILITY.businessHubVortexAccess ? settle('tokens', listVortexTokens(bizId, { strict: true })) : Promise.resolve([]),
        allScope && LAUNCH_VISIBILITY.businessHubVortexAccess ? settle('codes', listAccessCodes(bizId, { strict: true })) : Promise.resolve([]),
        settle('roles', listJobRoles(bizId)),
        allScope ? settle('offboarding', listOffboardingRecords(bizId)) : Promise.resolve([]),
      ]);
      if (!current()) return;
      lifecycle.loadedScope = workspaceScopeKey;
      setTeamSectionErrors(errors);
      if (roles) setJobRoles(roles);
      if (offboarding) setOffboardingRecords(offboarding);
      // listMemberships returns user_email; the team table expects member_email.
      setRosterScope(m.scope);
      setMembers(m.members.map((row) => ({ ...row, member_email: row.member_email || row.user_email })));
      setInvitations(inv);
      if (managed) setManagedBiz(managed);
      if (tokens) setVortexTokens(tokens);
      if (codes) setAccessCodes(codes);
      setMembersRead("ready");
    } catch { if (current()) { setMembers([]);setMembersRead("error");toast.error(t('businessHub.toastLoadTeamFail')); } }
    finally { if (current()) setMembersLoading(false); }
  }, [bizId, t, workspaceScopeKey]);

  // ── team ──────────────────────────────────────────────────────────────────
  async function handleInviteMember() {
    const action = beginSecondaryAction('team-administration');
    if (!action || rosterScope !== 'all') { action?.finish(); return; }
    try {
    if (!form.invite_email?.trim()) { setFormErr(t('businessHub.errEmailRequired')); return; }
    if (!form.invite_role) { setFormErr(t('businessHub.errRoleRequired')); return; }
    // S-03: optional pay rate, entered in major units, stored as cents.
    let payRateCents;
    if (form.invite_pay_rate !== undefined && form.invite_pay_rate !== '') {
      const parsed = Number(form.invite_pay_rate);
      if (!Number.isFinite(parsed) || parsed < 0) { setFormErr(t('businessHub.errPayRateInvalid')); return; }
      payRateCents = Math.round(parsed * 100);
    }
    setSaving(true);
    try {
      const result = await inviteMember(bizId, {
        email: form.invite_email.trim(),
        role: form.invite_role,
        member_type: form.invite_member_type || 'staff',
        company_name: form.invite_company_name?.trim() || undefined,
        job_role: form.invite_job_role || undefined,
        pay_rate_cents: payRateCents,
        pay_rate_period: payRateCents !== undefined ? (form.invite_pay_period || 'hour') : undefined,
      });
      if (!action.current()) return;
      toast.success(result.user_found ? t('businessHub.toastInviteSent') : t('businessHub.toastInviteRecorded'));
      closeModal();
      await loadTeam();
    } catch (e) { if (action.current()) setFormErr(e?.response?.data?.error || t('businessHub.toastInviteSendFail')); }
    finally { if (action.current()) setSaving(false); }
    } finally { action.finish(); }
  }

  async function handleRevokeMember(member) {
    const action = beginSecondaryAction('team-administration');
    if (!action || rosterScope !== 'all') { action?.finish(); return; }
    try {
    const isActive = member.status === 'active';
    const name = member.first_name || member.invite_email;
    if (!isActive) {
      if (!window.confirm(t('businessHub.confirmCancelInvite', { email: member.invite_email }))) return;
      try {
        await revokeMember(bizId, member.id);
      if (!action.current()) return;
        toast.success(t('businessHub.toastMemberRemoved'));
        await loadTeam();
      } catch (e) {
      if (!action.current()) return;
        // The member may have become active since the list loaded; the
        // server then applies the offboarding blocker gate to this route
        // too, and that refusal deserves its honest message.
        if (e?.response?.status === 409 && e?.response?.data?.code === 'remove_blocked') {
          toast.error(t('businessHub.toastMemberRemoveBlocked'));
        } else {
          toast.error(t('businessHub.toastMemberRemoveFail'));
        }
      }
      return;
    }
    // 297 (G5-34, D-1866) / G5-R34 (D-1842): show everything the removal
    // will move before asking, all 8 preview counts plus any blockers,
    // not just tasks and visits.
    // A failed preview cannot authorize an unseen reassignment.
    let preview = null;
    try { preview = await getOffboardingPreview(bizId, member.id); } catch { if (action.current()) toast.error(t('businessHub.toastMemberRemoveFail')); return; }
    if (!action.current() || !preview) return;
    const counts = preview?.counts || {};
    const blockers = (preview?.blockers || []).filter((b) => b === 'visit_in_progress' || b === 'clocked_in');
    const blockerText = blockers.map((b) => t(b === 'clocked_in' ? 'businessHub.removeBlockerClockedIn' : 'businessHub.removeBlockerVisitInProgress')).join(' ');
    const label = preview
      ? t('businessHub.confirmRemoveMemberFull', {
        name,
        tasks: counts.open_tasks ?? 0,
        visits: counts.upcoming_visits ?? 0,
        inProgress: counts.in_progress_visits ?? 0,
        crew: counts.crew_spots ?? 0,
        exceptions: counts.exceptions_routed_to_me ?? 0,
        coverage: counts.coverage_claims ?? 0,
        shifts: counts.future_shifts ?? 0,
        clockIns: counts.open_clock_ins ?? 0,
      }) + (blockerText ? ` ${t('businessHub.confirmRemoveMemberBlockers', { blockers: blockerText })}` : '')
      : t('businessHub.confirmRemoveMember', { name });
    if (!window.confirm(label)) return;
    // G5-R30 (D-1832): blockers need an explicit second confirm — the
    // removal moves in-progress work to a manager and closes the punch.
    let overrideBlockers = false;
    if (blockers.length) {
      if (!window.confirm(t('businessHub.confirmRemoveMemberOverride', { name }))) return;
      overrideBlockers = true;
    }
    try {
      // Active members are kicked via the dedicated remove endpoint.
      // Pending invites — including invites sent to existing users — are
      // cancelled through revokeMember (S-10): the Vortex-gated deny
      // endpoint 503s while Vortex is launch-hidden, which left owners
      // unable to withdraw an invite sent to the wrong person.
      const removed = await removeMembership(bizId, member.id, overrideBlockers ? { override_blockers: true } : undefined);
      if (!action.current()) return;
      setLastOffboarding({ name, offboarding: removed?.offboarding || null });
      toast.success(t('businessHub.toastMemberRemoved'));
      await loadTeam();
    } catch (e) {
      if (!action.current()) return;
      // Server backstop: a direct call (or a stale preview) that hits a
      // blocker without the override gets a 409, not a silent removal.
      if (e?.response?.status === 409 && e?.response?.data?.code === 'remove_blocked') {
        toast.error(t('businessHub.toastMemberRemoveBlocked'));
      } else {
        toast.error(t('businessHub.toastMemberRemoveFail'));
      }
    }
    } finally { action.finish(); }
  }

  async function handleResendInvite(member) {
    const action = beginSecondaryAction('team-administration');
    if (!action || rosterScope !== 'all') { action?.finish(); return; }
    try {
    if (!bizId) return;
    try {
      await resendMemberInvite(bizId, member.id);
      if (!action.current()) return;
      toast.success(t('businessHub.toastInviteResent'));
      await loadTeam();
    } catch { if (action.current()) toast.error(t('businessHub.toastInviteResendFail')); }
    } finally { action.finish(); }
  }

  // S-10: expire a pending invite immediately (no waiting for the sweep).
  async function handleExpireInvite(member) {
    const action = beginSecondaryAction('team-administration');
    if (!action || rosterScope !== 'all') { action?.finish(); return; }
    try {
    if (!bizId) return;
    if (!window.confirm(t('businessHub.confirmExpireInvite', { email: member.invite_email }))) return;
    try {
      await expireMemberInvite(bizId, member.id);
      if (!action.current()) return;
      toast.success(t('businessHub.toastInviteExpired'));
      await loadTeam();
    } catch { if (action.current()) toast.error(t('businessHub.toastInviteExpireFail')); }
    } finally { action.finish(); }
  }

  // S-11 (Slice B BT-10): rehire sends an invitation pre-filled with
  // the previous role/job/pay; the person must accept to rejoin, and the
  // owner must approve first when the owner removed them.
  async function handleRehire(record) {
    const action = beginSecondaryAction('team-administration');
    if (!action || rosterScope !== 'all') { action?.finish(); return; }
    try {
    if (!bizId || !record.user_id) return;
    if (!window.confirm(t('businessHub.confirmRehire', { name: record.user_name || record.user_email }))) return;
    try {
      const data = await rehireMember(bizId, { user_id: record.user_id });
      if (!action.current()) return;
      toast.success(t(data?.requiresOwnerApproval ? 'businessHub.toastRehireInviteNeedsApproval' : 'businessHub.toastRehireInviteSent'));
      await loadTeam();
    } catch (err) {
      if (action.current()) toast.error(err?.response?.data?.error || t('businessHub.toastRehireFail'));
    }
    } finally { action.finish(); }
  }

  async function handleApproveRehire(member) {
    const action = beginSecondaryAction('team-administration');
    if (!action || rosterScope !== 'all') { action?.finish(); return; }
    try {
    if (!bizId || !member?.id) return;
    try {
      await approveRehire(bizId, member.id);
      if (!action.current()) return;
      toast.success(t('businessHub.toastRehireApproved'));
      await loadTeam();
    } catch (err) {
      if (action.current()) toast.error(err?.response?.data?.error || t('businessHub.toastRehireApproveFail'));
    }
    } finally { action.finish(); }
  }

  async function handleApproveMember(member) {
    const action = beginSecondaryAction('membership-decision');
    if (!action || rosterScope !== 'all') { action?.finish();return; }
    try {
      await approveMembership(bizId, member.id);
      if (action.current()) { toast.success(t('businessHub.toastMemberApproved')); await loadTeam(); }
    } catch { if (action.current()) toast.error(t('businessHub.toastMemberApproveFail')); }
    finally { action.finish(); }
  }

  async function handleDenyMember(member) {
    const action = beginSecondaryAction('membership-decision');
    if (!action || rosterScope !== 'all') { action?.finish();return; }
    try {
      if (!window.confirm(t('businessHub.confirmDenyMember'))) return;
      await denyMembership(bizId, member.id);
      if (action.current()) { toast.success(t('businessHub.toastMemberDenied')); await loadTeam(); }
    } catch { if (action.current()) toast.error(t('businessHub.toastMemberDenyFail')); }
    finally { action.finish(); }
  }

  // S-09: a role change no longer fires straight from the dropdown. It
  // opens a confirmation that requires a reason; the server records the
  // reason in the audit log and rejects unconfirmed changes.
  function handleChangeMemberRole(member, newRole) {
    if (!bizId) return;
    if (newRole === member.role) return;
    setFormErr('');
    setRoleChange({ member, newRole, reason: '' });
  }

  async function confirmChangeMemberRole() {
    const action = beginSecondaryAction('team-administration');
    if (!action || rosterScope !== 'all') { action?.finish(); return; }
    try {
    if (!roleChange) return;
    const reason = roleChange.reason.trim();
    if (!reason) { setFormErr(t('businessHub.errReasonRequired')); return; }
    setSaving(true);
    try {
      await changeMembershipRole(bizId, roleChange.member.id, roleChange.newRole, { reason, confirm: true });
      if (!action.current()) return;
      toast.success(t('businessHub.toastRoleChanged'));
      setRoleChange(null);
      setFormErr('');
      await loadTeam();
    } catch { if (action.current()) toast.error(t('businessHub.toastRoleChangeFail')); }
    finally { if (action.current()) setSaving(false); }
    } finally { action.finish(); }
  }

  async function handleAcceptInvitation(inv) {
    try {
      await acceptInvitation(inv.id);
      toast.success(t('businessHub.toastInviteAccepted', { name: inv.business_name }));
      await loadTeam();
    } catch (e) { toast.error(e?.response?.data?.error || t('businessHub.toastInviteAcceptFail')); }
  }

  async function handleDeclineInvitation(inv) {
    try {
      await declineInvitation(inv.id);
      toast.success(t('businessHub.toastInviteDeclined'));
      await loadTeam();
    } catch { toast.error(t('businessHub.toastInviteDeclineFail')); }
  }

  // ── vortex token handlers ─────────────────────────────────────────────────
  // The same authorized mutation and list re-read are retained; its
  // response may only update the scope that initiated it.
  async function refreshSecondaryList(action, kind) {
    if (!action.current()) return;
    const rows = await (kind === 'tokens'
      ? listVortexTokens(bizId, { strict: true })
      : listAccessCodes(bizId, { strict: true })).catch(() => null);
    if (!action.current()) return;
    if (rows) {
      if (kind === 'tokens') setVortexTokens(rows); else setAccessCodes(rows);
      setTeamSectionErrors(e => ({ ...e, [kind]: false }));
    } else setTeamSectionErrors(e => ({ ...e, [kind]: true }));
  }

  async function handleGenerateToken() {
    const action = beginSecondaryAction('tokens');
    if (!action) return;
    setGeneratingToken(true);
    try {
      await generateVortexToken(bizId, tokenForm);
      if (action.current()) toast.success(t('businessHub.toastVortexGenerated'));
      await refreshSecondaryList(action, 'tokens');
    } catch (e) { if (action.current()) toast.error(e?.response?.data?.error || t('businessHub.toastVortexGenerateFail')); }
    finally { if (action.current()) setGeneratingToken(false); action.finish(); }
  }

  async function handleRevokeToken(tokenId) {
    const action = beginSecondaryAction('tokens');
    if (!action) return;
    try {
      await revokeVortexToken(bizId, tokenId);
      if (action.current()) toast.success(t('businessHub.toastTokenRevoked'));
      await refreshSecondaryList(action, 'tokens');
    } catch { if (action.current()) toast.error(t('businessHub.toastTokenRevokeFail')); }
    finally { action.finish(); }
  }

  async function handleCreateAccessCode() {
    const action = beginSecondaryAction('codes');
    if (!action) return;
    setGeneratingAccessCode(true);
    try {
      const label = accessCodeForm.label.trim();
      const maxUses = parseInt(accessCodeForm.max_uses, 10);
      const expiresInDays = parseInt(accessCodeForm.expires_in_days, 10);
      const created = await createAccessCode(bizId, {
        role: accessCodeForm.role,
        label: label || null,
        requires_approval: accessCodeForm.requires_approval,
        max_uses: Number.isFinite(maxUses) && maxUses >= 1 ? maxUses : undefined,
        expires_in_days: Number.isFinite(expiresInDays) && expiresInDays >= 1 ? expiresInDays : undefined,
      });
      if (!action.current()) return;
      // Show-once: original server response only, never carry to another workspace.
      if (created?.code) setShowOnceCode({ code: created.code, label: created.label, role: created.role });
      toast.success(t('businessHub.toastAccessCodeCreated'));
      setAccessCodeForm(current => ({ ...current, label: '', max_uses: '', expires_in_days: '' }));
      await refreshSecondaryList(action, 'codes');
    } catch (e) { if (action.current()) toast.error(e?.response?.data?.error || t('businessHub.toastAccessCodeCreateFail')); }
    finally { if (action.current()) setGeneratingAccessCode(false); action.finish(); }
  }

  async function handleRevokeAccessCode(codeId) {
    const action = beginSecondaryAction('codes');
    if (!action) return;
    try {
      await revokeAccessCode(bizId, codeId);
      if (action.current()) toast.success(t('businessHub.toastAccessCodeRevoked'));
      await refreshSecondaryList(action, 'codes');
    } catch { if (action.current()) toast.error(t('businessHub.toastAccessCodeRevokeFail')); }
    finally { action.finish(); }
  }

  async function handleRotateAccessCode(codeId) {
    const action = beginSecondaryAction('codes');
    if (!action) return;
    try {
      if (!window.confirm(t('businessHub.confirmRotateCode'))) return;
      const rotated = await rotateAccessCode(bizId, codeId);
      if (!action.current()) return;
      // Show-once: original server response only, never carry to another workspace.
      if (rotated?.code) setShowOnceCode({ code: rotated.code, label: rotated.label, role: rotated.role });
      toast.success(t('businessHub.toastCodeRotated'));
      await refreshSecondaryList(action, 'codes');
    } catch { if (action.current()) toast.error(t('businessHub.toastCodeRotateFail')); }
    finally { action.finish(); }
  }

  function clearEmptyRoster() {
    setMembers([]); setVortexTokens([]); setAccessCodes([]);
  }
  function beginBusinessSwitch() {
    setMembersLoading(true); setMembers([]);
  }
  return {
    teamReady, scopedMembers, membersLoading, membersRead, teamReadScope, rosterScope: teamReady ? rosterScope : 'unknown',
    jobRoles, roleChange, setRoleChange, permissionsMember, setPermissionsMember,
    invitations, managedBiz, offboardingRecords, lastOffboarding,
    vortexTokens, tokenForm, setTokenForm, generatingToken,
    accessCodes, accessCodeForm, setAccessCodeForm, generatingAccessCode,
    showOnceCode, setShowOnceCode, teamSectionErrors,
    loadTeam, clearEmptyRoster, beginBusinessSwitch,
    handleInviteMember, handleRevokeMember, handleResendInvite, handleExpireInvite,
    handleRehire, handleApproveRehire, handleApproveMember, handleDenyMember,
    handleChangeMemberRole, confirmChangeMemberRole, handleAcceptInvitation, handleDeclineInvitation,
    handleGenerateToken, handleRevokeToken, handleCreateAccessCode, handleRevokeAccessCode, handleRotateAccessCode,
  };
}

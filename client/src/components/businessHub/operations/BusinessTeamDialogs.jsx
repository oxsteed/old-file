import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import BusinessWorkspaceDialog from '../BusinessWorkspaceDialog';

const ROLE_LABEL_KEYS = {
  manager: 'businessHub.roleManager', representative: 'businessHub.roleRepresentative',
  employee: 'businessHub.roleEmployee', support_agent: 'businessHub.roleSupportAgent',
};

export function TeamInviteDialog({ form, fc, currentRole, canViewPayroll, jobRoles, formErr, saving, closeModal, handleInviteMember }) {
  const { t } = useTranslation();
  const id = useId();
  return <BusinessWorkspaceDialog title={t('businessHub.modalInviteMember')} onClose={closeModal} busy={saving}>
    <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)', marginBottom: '1rem' }}>
      {t('businessHub.inviteMemberDesc')}
    </p>
    <div className="bh-field">
      <label htmlFor={id+'-invite_email'}>{t('businessHub.fieldEmailRequired')}</label>
      <input
        type="email"
        id={id+'-invite_email'} name="invite_email"
        value={form.invite_email || ''}
        onChange={fc}
        placeholder={t('businessHub.placeholderInviteEmail')}
      />
    </div>
    <div className="bh-field">
      <label htmlFor={id+'-invite_role'}>{t('businessHub.fieldRoleRequired')}</label>
      <select id={id+'-invite_role'} name="invite_role" value={form.invite_role || 'representative'} onChange={fc}>
        <option value="employee">{t('businessHub.roleEmployeeDesc')}</option>
        <option value="representative">{t('businessHub.roleRepresentativeDesc')}</option>
        <option value="support_agent">{t('businessHub.roleSupportAgentDesc')}</option>
        {/* S-09: only owners can create managers. */}
        {currentRole === 'owner' && (
          <option value="manager">{t('businessHub.roleManagerDesc')}</option>
        )}
      </select>
    </div>
    <div className="bh-field">
      <label htmlFor={id+'-invite_member_type'}>{t('businessHub.fieldMemberType')}</label>
      <select id={id+'-invite_member_type'} name="invite_member_type" value={form.invite_member_type || 'staff'} onChange={fc}>
        <option value="staff">{t('businessHub.memberTypeEmployee')}</option>
        <option value="subcontractor">{t('businessHub.memberTypeSubcontractor')}</option>
      </select>
    </div>
    {(form.invite_member_type === 'subcontractor') && (
      <div className="bh-field">
        <label htmlFor={id+'-invite_company_name'}>{t('businessHub.fieldCompanyName')}</label>
        <input
          type="text"
          id={id+'-invite_company_name'} name="invite_company_name"
          value={form.invite_company_name || ''}
          onChange={fc}
          maxLength={120}
          placeholder={t('businessHub.placeholderCompanyName')}
        />
      </div>
    )}
    <div className="bh-field">
      <label htmlFor={id+'-invite_job_role'}>{t('businessHub.fieldJobRole')}</label>
      <select id={id+'-invite_job_role'} name="invite_job_role" value={form.invite_job_role || ''} onChange={fc}>
        <option value="">{t('businessHub.jobRoleNone')}</option>
        {jobRoles.map((jr) => (
          <option key={jr.code} value={jr.code}>{jr.name}</option>
        ))}
      </select>
    </div>
    {/* BT-2: the pay rate is visible only to payroll.view holders;
        anyone else invites without setting a rate they cannot see. */}
    {canViewPayroll && (
    <div className="bh-field">
      <label htmlFor={id+'-invite_pay_rate'}>{t('businessHub.fieldPayRate')}</label>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <input
          type="number"
          min="0"
          step="0.01"
          id={id+'-invite_pay_rate'} name="invite_pay_rate"
          value={form.invite_pay_rate || ''}
          onChange={fc}
          placeholder={t('businessHub.placeholderPayRate')}
        />
        <select aria-label={t('careers.fields.payPeriod')} name="invite_pay_period" value={form.invite_pay_period || 'hour'} onChange={fc}>
          <option value="hour">{t('businessHub.payPeriodHour')}</option>
          <option value="week">{t('businessHub.payPeriodWeek')}</option>
          <option value="month">{t('businessHub.payPeriodMonth')}</option>
          <option value="year">{t('businessHub.payPeriodYear')}</option>
        </select>
      </div>
    </div>
    )}
    {formErr && <p role="alert" style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
    <div className="bh-modal-actions">
      <button className="bh-btn" data-workspace-dialog-cancel data-track="ui.83b215c0c9.24">{t('businessHub.btnCancel')}</button>
      <button className="bh-btn primary" onClick={handleInviteMember} disabled={saving} data-track="ui.83b215c0c9.25">{saving ? t('businessHub.btnSending') : t('businessHub.btnSendInvite')}</button>
    </div>
  </BusinessWorkspaceDialog>;
}

export function TeamRoleChangeDialog({ roleChange, onReasonChange, formErr, saving, onClose, confirmChangeMemberRole }) {
  const { t } = useTranslation();
  const id = useId();
  return <BusinessWorkspaceDialog title={t('businessHub.modalChangeRole')} onClose={onClose} busy={saving}>
    <p style={{ fontSize: '0.85rem', color: 'var(--muted-text)', marginBottom: '1rem' }}>
      {t('businessHub.changeRoleDesc', {
        name: roleChange.member.first_name || roleChange.member.invite_email,
        from: t(ROLE_LABEL_KEYS[roleChange.member.role] || 'businessHub.roleEmployee'),
        to: t(ROLE_LABEL_KEYS[roleChange.newRole] || 'businessHub.roleEmployee'),
      })}
    </p>
    <div className="bh-field">
      <label htmlFor={id+'-reason'}>{t('businessHub.fieldChangeReason')}</label>
      <textarea id={id+'-reason'}
        value={roleChange.reason}
        onChange={e => onReasonChange(e.target.value)}
        placeholder={t('businessHub.placeholderChangeReason')}
        rows={3}
      />
    </div>
    {formErr && <p role="alert" style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
    <div className="bh-modal-actions">
      <button className="bh-btn" data-workspace-dialog-cancel data-track="ui.83b215c0c9.101">{t('businessHub.btnCancel')}</button>
      <button className="bh-btn primary" onClick={confirmChangeMemberRole} disabled={saving} data-track="ui.83b215c0c9.102">{t('businessHub.btnConfirmChange')}</button>
    </div>
  </BusinessWorkspaceDialog>;
}

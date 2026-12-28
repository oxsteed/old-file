import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import BusinessWorkspaceDialog from '../BusinessWorkspaceDialog';

export function BusinessServiceDialog({ modal, form, fc, setForm, saving, dirty, formErr, onClose, onSave }) {
  const { t } = useTranslation();
  const id = useId();
  return <BusinessWorkspaceDialog title={modal === 'add-service' ? t('businessHub.modalAddService') : t('businessHub.modalEditService')} busy={saving} dirty={dirty} onClose={onClose}>
    <div className="bh-field">
      <label htmlFor={id+'-name'}>{t('businessHub.fieldServiceNameRequired')}</label>
      <input type="text" id={id+'-name'} name="name" value={form.name || ''} onChange={fc} placeholder={t('businessHub.placeholderServiceName')} />
    </div>
    <div className="bh-field">
      <label htmlFor={id+'-description'}>{t('businessHub.fieldServiceDescription')}</label>
      <textarea id={id+'-description'} name="description" rows="3" value={form.description || ''} onChange={fc} placeholder={t('businessHub.placeholderServiceDesc')} />
    </div>
    <div className="bh-field bh-responsive-grid-2">
      <div>
        <label htmlFor={id+'-price'}>{t('businessHub.fieldPriceRequired')}</label>
        <input type="number" id={id+'-price'} name="price" value={form.price ?? ''} onChange={fc} placeholder={t('businessHub.placeholderPrice')} step="0.01" min="0" />
      </div>
      <div>
        <label htmlFor={id+'-price_unit'}>{t('businessHub.fieldPriceUnit')}</label>
        <select id={id+'-price_unit'} name="price_unit" value={form.price_unit || 'flat'} onChange={fc}>
          <option value="flat">{t('businessHub.priceUnitFlat')}</option>
          <option value="hour">{t('businessHub.priceUnitHour')}</option>
          <option value="starting_at">{t('businessHub.priceUnitStarting')}</option>
          <option value="quote">{t('businessHub.priceUnitQuote')}</option>
        </select>
      </div>
    </div>
    <div className="bh-field bh-responsive-grid-2">
      <div>
        <label htmlFor={id+'-duration'}>{t('businessHub.fieldDuration')}</label>
        <input type="text" id={id+'-duration'} name="duration" value={form.duration || ''} onChange={fc} placeholder={t('businessHub.placeholderDuration')} />
      </div>
      <div>
        <label htmlFor={id+'-category'}>{t('businessHub.fieldCategory')}</label>
        <input type="text" id={id+'-category'} name="category" value={form.category || ''} onChange={fc} placeholder={t('businessHub.placeholderCategory')} />
      </div>
    </div>
    <div className="bh-content-toggle-group">
      <label className="bh-content-toggle">
        <input type="checkbox" name="popular" checked={form.popular || false} onChange={e => setForm(f => ({ ...f, popular: e.target.checked }))} data-track="ui.83b215c0c9.26" />
        {t('businessHub.fieldPopular')}
      </label>
      <label className="bh-content-toggle">
        <input type="checkbox" name="is_active" checked={form.is_active !== false} onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} data-track="ui.83b215c0c9.27" />
        {t('businessHub.fieldActive')}
      </label>
    </div>
    {formErr && <p role="alert" style={{ color: '#f87171', fontSize: '0.85rem', marginBottom: '0.5rem' }}>{formErr}</p>}
    <div className="bh-modal-actions">
      <button className="bh-btn" data-workspace-dialog-cancel data-track="ui.83b215c0c9.28">{t('businessHub.btnCancel')}</button>
      <button className="bh-btn primary" onClick={onSave} disabled={saving} data-track="ui.83b215c0c9.29">{saving ? t('businessHub.btnSaving') : t('businessHub.btnSaveService')}</button>
    </div>
  </BusinessWorkspaceDialog>;
}

export function BusinessHoursDialog({ form, setForm, saving, dirty, formErr, onClose, onSave }) {
  const { t } = useTranslation();
  const id = useId();
  const days = [t('businessHub.daysSunday'), t('businessHub.daysMonday'), t('businessHub.daysTuesday'), t('businessHub.daysWednesday'), t('businessHub.daysThursday'), t('businessHub.daysFriday'), t('businessHub.daysSaturday')];
  return <BusinessWorkspaceDialog title={t('businessHub.modalEditHours')} busy={saving} dirty={dirty} onClose={onClose}>
    <p className="bh-content-dialog-note">{t('businessHub.helpHours')}</p>
    <div className="bh-hours-edit-days">
      {days.map((day, dayNum) => {
        const isClosed = form[`closed_${dayNum}`];
        return <fieldset className="bh-hours-edit-day" key={dayNum}>
          <legend>{day}</legend>
          <label className="bh-content-toggle">
            <input type="checkbox" checked={Boolean(isClosed)} onChange={e => setForm(f => ({ ...f, [`closed_${dayNum}`]: e.target.checked }))} data-track="ui.83b215c0c9.36" />
            {t('businessHub.closed')}
          </label>
          {!isClosed && <div className="bh-responsive-grid-2 bh-responsive-grid-2--compact">
            <div className="bh-field">
              <label htmlFor={id+`-start-${dayNum}`}>{t('businessHub.fieldStartTime')}</label>
              <input id={id+`-start-${dayNum}`} type="time" value={form[`start_${dayNum}`] || ''} onChange={e => setForm(f => ({ ...f, [`start_${dayNum}`]: e.target.value }))} />
            </div>
            <div className="bh-field">
              <label htmlFor={id+`-end-${dayNum}`}>{t('businessHub.fieldEndTime')}</label>
              <input id={id+`-end-${dayNum}`} type="time" value={form[`end_${dayNum}`] || ''} onChange={e => setForm(f => ({ ...f, [`end_${dayNum}`]: e.target.value }))} />
            </div>
          </div>}
        </fieldset>;
      })}
    </div>
    {formErr && <p role="alert" className="bh-error">{formErr}</p>}
    <div className="bh-modal-actions">
      <button className="bh-btn" data-workspace-dialog-cancel data-track="ui.83b215c0c9.37">{t('businessHub.btnCancel')}</button>
      <button className="bh-btn primary" onClick={onSave} disabled={saving} data-track="ui.83b215c0c9.38">{saving ? t('businessHub.btnSaving') : t('businessHub.btnSaveHours')}</button>
    </div>
  </BusinessWorkspaceDialog>;
}

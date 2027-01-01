import React, { useState, useCallback, useRef } from 'react';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';
import WorkspaceRoomState from './WorkspaceRoomState';
import BusinessWorkspaceDialog from './BusinessWorkspaceDialog';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Edit2, Trash2, Plus, Clock, DollarSign } from 'lucide-react';
import '../../styles/BusinessServicesTab.css';
import { ServiceBlockedTimes } from './ServiceBlockedTimes';
import ServiceScheduleControls from './ServiceScheduleControls';
import QuickAddRow from '../quick/QuickAddRow';
import { businessServiceCurrency } from '../../lib/businessServiceMoney';

// Helper: normalise a service row regardless of DB schema version
function normaliseService(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    id: s.id,
    name: s.name || '',
    description: s.description || '',
    category: s.category || '',
    // new schema uses duration_minutes; old schema uses duration (in minutes)
    duration_minutes: s.duration_minutes ?? s.duration ?? 60,
    // Review P1-5-F04: between-appointment buffer the slot engine applies.
    preparation_minutes: s.preparation_minutes ?? 0,
    // new schema uses base_price_cents; old schema uses price (float dollars)
    base_price_cents: s.base_price_cents ?? (s.price != null ? Math.round(parseFloat(s.price) * 100) : 0),
    max_capacity: s.max_capacity ?? 1,
    min_notice_hours: s.min_notice_hours ?? 24,
    cancellation_policy_hours: s.cancellation_policy_hours ?? 24,
    allow_online_booking: s.allow_online_booking === true,
    is_active: s.is_active !== false, // default true if missing
    staff_count: s.staff_count ?? null,
    paused_at:s.paused_at,paused_until:s.paused_until,price_unit:s.price_unit||'flat',popular:!!s.popular,
    availability:s.availability||[],assigned_staff:s.assigned_staff||[],currency_code:s.currency_code,
  };
}

export function BusinessServicesTab({ businessId, scopeKey, timezone,currency, canManageCalendar=false, canAssignStaff=false }) {
  const { t } = useTranslation();
  const read = useCallback(async () => {
    const response = await api.get(`/businesses/${businessId}/services/manage`);
    const raw = Array.isArray(response.data) ? response.data : Array.isArray(response.data?.services) ? response.data.services : response.data?.data;
    if (!Array.isArray(raw) || raw.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid bookable services response');
    return raw.map(normaliseService).filter(Boolean);
  }, [businessId]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, 'bookable-services']), enabled: Boolean(businessId), read });
  const services = resource.data || [];
  const operatingCurrency=businessServiceCurrency(currency);
  const serviceCurrency=service=>service?.currency_code===undefined?operatingCurrency:businessServiceCurrency(service.currency_code);
  const loadServices = resource.reload;
  const [showForm, setShowForm] = useState(false);
  const [busy,setBusy]=useState(false),lock=useRef(false);
  const [selectedService, setSelectedService] = useState(null);
  const formCurrency=serviceCurrency(selectedService);
  const baseline=useRef('');const [saveError,setSaveError]=useState('');
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category: '',
    duration_minutes: 60,
    base_price_cents: 0,
    max_capacity: 1,
    min_notice_hours: 24,
    cancellation_policy_hours: 24,
    allow_online_booking: false,
    preparation_minutes: 0, price_unit:'flat',popular:false
  });

  const handleSaveService = async () => {
    if(lock.current||!formCurrency)return;
    if (!formData.name?.trim() || formData.duration_minutes < 15 || !Number.isSafeInteger(formData.base_price_cents) || formData.base_price_cents<0) {
      toast.error(t('businessServices.toastInvalidFields'));
      return;
    }
    // Review P1-5-F04: the buffer is server-clamped to 0..240 as well.
    const buffer = Math.max(0, Math.min(240, parseInt(formData.preparation_minutes, 10) || 0));
    const payload = { ...formData, preparation_minutes: buffer,currency_code:formCurrency };

    lock.current=true;setBusy(true);setSaveError('');
    try {
      if (selectedService) {
        await api.put(
          `/businesses/${businessId}/services/${selectedService.id}`,
          payload
        );
        toast.success(t('businessServices.toastUpdated'));
      } else {
        await api.post(`/businesses/${businessId}/services`, payload);
        toast.success(t('businessServices.toastCreated'));
      }
      setShowForm(false);
      setSelectedService(null);
      setFormData({
        name: '',
        description: '',
        category: '',
        duration_minutes: 60,
        base_price_cents: 0,
        max_capacity: 1,
        min_notice_hours: 24,
        cancellation_policy_hours: 24,
        allow_online_booking: false,
        preparation_minutes: 0, price_unit:'flat',popular:false
      });
      loadServices();
    } catch (error) {
      setSaveError(error?.response?.data?.error||t('businessServices.toastSaveFailed'));
      toast.error(t('businessServices.toastSaveFailed'));
    }finally{lock.current=false;setBusy(false);}
  };

  const handleDeleteService = async (serviceId,active) => {
    if(lock.current || !window.confirm(t(active?'businessServices.confirmDeactivate':'businessServices.confirmReactivate'))) return;
    lock.current=true;setBusy(true);
    try {
      await api.put(`/businesses/${businessId}/services/${serviceId}`, {
        is_active: !active
      });
      toast.success(t(active?'businessServices.toastDeactivated':'businessServices.toastUpdated'));
      loadServices();
    } catch (error) {
      toast.error(t('businessServices.toastDeleteFailed'));
    }finally{lock.current=false;setBusy(false);}
  };

  const handleEditService = (service) => {
    setSelectedService(service);
    const next={
      name: service.name,
      description: service.description || '',
      category: service.category || '',
      duration_minutes: service.duration_minutes,
      base_price_cents: service.base_price_cents,
      max_capacity: service.max_capacity,
      min_notice_hours: service.min_notice_hours,
      cancellation_policy_hours: service.cancellation_policy_hours,
      allow_online_booking: service.allow_online_booking === true,
      preparation_minutes: service.preparation_minutes ?? 0,price_unit:service.price_unit,popular:service.popular
    };
    setFormData(next);baseline.current=JSON.stringify(next);setSaveError('');
    setShowForm(true);
  };

  const resetForm = () => {
    setSelectedService(null);
    const next={
      name: '',
      description: '',
      category: '',
      duration_minutes: 60,
      base_price_cents: 0,
      max_capacity: 1,
      min_notice_hours: 24,
      cancellation_policy_hours: 24,
      allow_online_booking: false,
      preparation_minutes: 0, price_unit:'flat',popular:false
    };
    setFormData(next);baseline.current=JSON.stringify(next);setSaveError('');
    setShowForm(true);
  };

  if (resource.status !== 'ready') return <div className="bst-services-container">
    <div className="bst-header"><h3>{t('businessServices.title')}</h3></div>
    <WorkspaceRoomState resource={resource} loadingLabel={t('businessServices.loading')} />
  </div>;

  return (
    <div className="bst-services-container">
      <div className="bst-header">
        <h3>{t('businessServices.title')}</h3>
        <button onClick={resetForm} disabled={busy||!operatingCurrency} className="bst-btn-new" data-track="ui.b1627ffe61.1">
          <Plus size={18} /> {t('businessServices.btnNew')}
        </button>
      </div>
      {!operatingCurrency&&<p role="status">{t('businessServices.fieldPrice')}: {t('common.unavailable')}</p>}
      {!showForm && operatingCurrency && (
        <details><summary>{t('businessServices.quickAddDisplayOnly')}</summary><QuickAddRow
          label={t('quickAdd.service')}
          withCategory
          onAdd={async ({ name, price, category }) => {
            if(lock.current)return false;lock.current=true;setBusy(true);
            try {
              await api.post(`/businesses/${businessId}/services`, {
                name, description: '', category, duration_minutes: 60, base_price_cents: Math.round(price * 100),
                max_capacity: 1, min_notice_hours: 24, cancellation_policy_hours: 24, allow_online_booking: false, preparation_minutes: 0,currency_code:operatingCurrency,
              });
              toast.success(t('businessServices.toastCreated'));
              loadServices();
              return true;
            } catch (error) {
              toast.error(error?.response?.data?.error || t('quickAdd.failed'));
              return false;
            }finally{lock.current=false;setBusy(false);}
          }}
        /></details>
      )}
      {showForm ? (
        <BusinessWorkspaceDialog title={selectedService?t('businessServices.formTitleEdit'):t('businessServices.formTitleCreate')} busy={busy} dirty={JSON.stringify(formData)!==baseline.current} onClose={()=>setShowForm(false)}>
        <div className="bst-form-container">
          {saveError&&<p role="alert">{saveError}</p>}
          <div className="bst-form-row">
            <div className="bst-form-group">
              <label>{t('businessServices.fieldServiceName')}</label>
              <input
                type="text" name="name"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                placeholder={t('businessServices.placeholderServiceName')}
                required
              />
            </div>
            <div className="bst-form-group">
              <label>{t('businessServices.fieldCategory')}</label>
              <input
                type="text"
                value={formData.category}
                onChange={(e) => setFormData({ ...formData, category: e.target.value })}
                placeholder={t('businessServices.placeholderCategory')}
              />
            </div>
          </div>
          <div className="bst-form-group">
            <label>{t('businessServices.fieldDescription')}</label>
            <textarea
              value={formData.description}
              onChange={(e) => setFormData({ ...formData, description: e.target.value })}
              placeholder={t('businessServices.placeholderDescription')}
              rows="3"
            />
          </div>
          <div className="bst-form-row">
            <div className="bst-form-group">
              <label>{t('businessServices.fieldDuration')}</label>
              <input
                type="number"
                min="15"
                step="15"
                value={formData.duration_minutes}
                onChange={(e) => setFormData({ ...formData, duration_minutes: parseInt(e.target.value) || 60 })}
                required
              />
            </div>
            <div className="bst-form-group">
              <label>{t('businessServices.fieldPrice')}</label>
              <input
                type="number" disabled={!formCurrency}
                min="0"
                step="0.01"
                value={formData.base_price_cents==null?'':formData.base_price_cents/100}
                onChange={(e) => {const amount=e.target.valueAsNumber;setFormData({ ...formData, base_price_cents:Number.isFinite(amount)?Math.round(amount*100):null });}}
              />
              <small>{formCurrency?formCurrency+' '+(formData.base_price_cents==null?'—':(formData.base_price_cents / 100).toFixed(2)):t('common.unavailable')}</small>
            </div>
          </div>
          <div className="bst-form-row">
            <div className="bst-form-group">
              <label>{t('businessServices.fieldCapacity')}</label>
              <input
                type="number"
                min="1"
                value={formData.max_capacity}
                onChange={(e) => setFormData({ ...formData, max_capacity: parseInt(e.target.value) || 1 })}
              />
            </div>
            <div className="bst-form-group">
              <label>{t('businessServices.fieldNotice')}</label>
              <input
                type="number"
                min="0"
                value={formData.min_notice_hours}
                onChange={(e) => setFormData({ ...formData, min_notice_hours: parseInt(e.target.value) || 0 })}
              />
            </div>
            <div className="bst-form-group">
              <label>{t('businessServices.fieldBuffer')}</label>
              <input
                type="number"
                min="0"
                max="240"
                value={formData.preparation_minutes}
                onChange={(e) => setFormData({ ...formData, preparation_minutes: parseInt(e.target.value) || 0 })}
              />
              <small>{t('businessServices.bufferHint')}</small>
            </div>
          </div>
          <div className="bst-form-row">
            <div className="bst-form-group"><label>{t('businessHub.fieldPriceUnit')}<select value={formData.price_unit||'flat'} onChange={e=>setFormData({...formData,price_unit:e.target.value})}>
              {Object.entries({flat:'priceUnitFlat',hour:'priceUnitHour',starting_at:'priceUnitStarting',quote:'priceUnitQuote'}).map(([value,key])=><option key={value} value={value}>{t('businessHub.'+key)}</option>)}
            </select></label></div>
            <div className="bst-form-group"><label><input type="checkbox" checked={!!formData.popular} onChange={e=>setFormData({...formData,popular:e.target.checked})} data-track-private data-track="ui.b1627ffe61.8"/>{t('businessHub.fieldPopular')}</label></div>
          </div>
          <div className="bst-form-group"><label>{t('businessServices.cancellationHours')}<input type="number" min="0" step="1" value={formData.cancellation_policy_hours} onChange={e=>setFormData({...formData,cancellation_policy_hours:Number(e.target.value)})}/></label></div>
          <div className="bst-form-group">
            <label>
              <input
                type="checkbox"
                checked={formData.allow_online_booking}
                onChange={(e) => setFormData({ ...formData, allow_online_booking: e.target.checked })} data-track="ui.b1627ffe61.7"
              />{' '}
              {t('businessServices.fieldOnlineBooking')}
            </label>
          </div>
          <div className="bst-form-buttons">
            <button type="button" data-workspace-dialog-cancel className="bst-btn-cancel" data-track="ui.b1627ffe61.2">{t('businessServices.btnCancel')}</button>
            <button onClick={handleSaveService} className="bst-btn-save" disabled={!formCurrency} data-track="ui.b1627ffe61.3">{t('businessServices.btnSave')}</button>
          </div>
        </div>
        </BusinessWorkspaceDialog>
      ) : (
        <div className="bst-services-grid">
          {services.length === 0 ? (
            <div className="bst-empty">
              <p>{t('businessServices.emptyTitle')}</p>
              <button onClick={resetForm} disabled={!operatingCurrency} className="bst-btn-new-large" data-track="ui.b1627ffe61.4">
                {t('businessServices.btnCreateFirst')}
              </button>
            </div>
          ) : (
            services.map((service) => (
              <div
                key={service.id}
                className={`bst-service-card${service.is_active ? '' : ' inactive'}`}
              >
                <div className="bst-service-header">
                  <h4>{service.name}</h4><span className="bst-category">{t(!service.is_active?'businessServices.statusInactive':service.paused_at&&(!service.paused_until||new Date(service.paused_until)>new Date())?'businessServices.statusPaused':service.allow_online_booking?'businessServices.statusBookable':'businessServices.statusDisplayOnly')}</span>
                  <div className="bst-service-actions">
                    <button
                      onClick={() => handleEditService(service)}
                      className="bst-btn-action"
                      aria-label={t('businessServices.ariaEdit')} data-track="ui.b1627ffe61.5"
                    >
                      <Edit2 size={16} />
                    </button>
                    <button
                      disabled={busy} onClick={() => handleDeleteService(service.id,service.is_active)}
                      className="bst-btn-action delete"
                      aria-label={t(service.is_active?'businessServices.confirmDeactivate':'businessServices.confirmReactivate')} data-track="ui.b1627ffe61.6"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
                {service.category ? <span className="bst-category">{service.category}</span> : null}
                {service.description ? (
                  <p className="bst-description">{service.description}</p>
                ) : null}
                <div className="bst-service-details">
                  <div className="bst-detail">
                    <Clock size={14} />
                    <span>{service.duration_minutes} min</span>
                  </div>
                  <div className="bst-detail">
                    <DollarSign size={14} />
                    <span>{serviceCurrency(service)?serviceCurrency(service)+' '+(service.base_price_cents / 100).toFixed(2):t('common.unavailable')}</span>
                  </div>
                  <div className="bst-detail">
                    <span className="bst-capacity">{t('businessServices.capacityPrefix')} {service.max_capacity}</span>
                  </div>
                  {service.preparation_minutes > 0 ? (
                    <div className="bst-detail">
                      <span>{t('businessServices.bufferPrefix')} {service.preparation_minutes} min</span>
                    </div>
                  ) : null}
                </div>
                {service.staff_count != null ? (
                  <div className="bst-staff-info">
                    {service.staff_count} {t('businessServices.staffAssigned')}
                  </div>
                ) : null}
                <ServiceScheduleControls key={`${businessId}:${service.id}`} businessId={businessId} service={service} timezone={timezone} canAssignStaff={canAssignStaff} canManageCalendar={canManageCalendar} onSaved={loadServices}/>
                {canManageCalendar && <ServiceBlockedTimes businessId={businessId} serviceId={service.id} timezone={timezone} />}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

import React, { useState, useCallback } from 'react';
import useWorkspaceResource from '../../hooks/useWorkspaceResource';
import WorkspaceRoomState from './WorkspaceRoomState';
import { useTranslation } from 'react-i18next';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Edit2, Trash2, Plus, Clock, DollarSign } from 'lucide-react';
import '../../styles/BusinessServicesTab.css';
import { ServiceBlockedTimes } from './ServiceBlockedTimes';
import QuickAddRow from '../quick/QuickAddRow';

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
    allow_online_booking: s.allow_online_booking !== false,
    is_active: s.is_active !== false, // default true if missing
    staff_count: s.staff_count ?? 0,
  };
}

export function BusinessServicesTab({ businessId, scopeKey }) {
  const { t } = useTranslation();
  const read = useCallback(async () => {
    const response = await api.get(`/businesses/${businessId}/services/manage`);
    const raw = Array.isArray(response.data) ? response.data : Array.isArray(response.data?.services) ? response.data.services : response.data?.data;
    if (!Array.isArray(raw) || raw.some(row => !row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid bookable services response');
    return raw.map(normaliseService).filter(Boolean);
  }, [businessId]);
  const resource = useWorkspaceResource({ scopeKey: JSON.stringify([scopeKey, businessId, 'bookable-services']), enabled: Boolean(businessId), read });
  const services = resource.data || [];
  const loadServices = resource.reload;
  const [showForm, setShowForm] = useState(false);
  const [selectedService, setSelectedService] = useState(null);
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    category: '',
    duration_minutes: 60,
    base_price_cents: 0,
    max_capacity: 1,
    min_notice_hours: 24,
    cancellation_policy_hours: 24,
    allow_online_booking: true,
    preparation_minutes: 0
  });

  const handleSaveService = async () => {
    if (!formData.name || formData.duration_minutes < 15) {
      toast.error(t('businessServices.toastInvalidFields'));
      return;
    }
    // Review P1-5-F04: the buffer is server-clamped to 0..240 as well.
    const buffer = Math.max(0, Math.min(240, parseInt(formData.preparation_minutes, 10) || 0));
    const payload = { ...formData, preparation_minutes: buffer };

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
        allow_online_booking: true,
        preparation_minutes: 0
      });
      loadServices();
    } catch (error) {
      toast.error(t('businessServices.toastSaveFailed'));
    }
  };

  const handleDeleteService = async (serviceId) => {
    if (!window.confirm(t('businessServices.confirmDeactivate'))) return;
    try {
      await api.put(`/businesses/${businessId}/services/${serviceId}`, {
        is_active: false
      });
      toast.success(t('businessServices.toastDeactivated'));
      loadServices();
    } catch (error) {
      toast.error(t('businessServices.toastDeleteFailed'));
    }
  };

  const handleEditService = (service) => {
    setSelectedService(service);
    setFormData({
      name: service.name,
      description: service.description || '',
      category: service.category || '',
      duration_minutes: service.duration_minutes,
      base_price_cents: service.base_price_cents,
      max_capacity: service.max_capacity,
      min_notice_hours: service.min_notice_hours,
      cancellation_policy_hours: service.cancellation_policy_hours,
      allow_online_booking: service.allow_online_booking !== false,
      preparation_minutes: service.preparation_minutes ?? 0
    });
    setShowForm(true);
  };

  const resetForm = () => {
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
      allow_online_booking: true,
      preparation_minutes: 0
    });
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
        <button onClick={resetForm} className="bst-btn-new" data-track="ui.b1627ffe61.1">
          <Plus size={18} /> {t('businessServices.btnNew')}
        </button>
      </div>
      {!showForm && (
        <QuickAddRow
          label={t('quickAdd.service')}
          withCategory
          onAdd={async ({ name, price, category }) => {
            try {
              await api.post(`/businesses/${businessId}/services`, {
                name, description: '', category, duration_minutes: 60, base_price_cents: Math.round(price * 100),
                max_capacity: 1, min_notice_hours: 24, cancellation_policy_hours: 24, allow_online_booking: true, preparation_minutes: 0,
              });
              toast.success(t('businessServices.toastCreated'));
              loadServices();
              return true;
            } catch (error) {
              toast.error(error?.response?.data?.error || t('quickAdd.failed'));
              return false;
            }
          }}
        />
      )}
      {showForm ? (
        <div className="bst-form-container">
          <h4>{selectedService ? t('businessServices.formTitleEdit') : t('businessServices.formTitleCreate')}</h4>
          <div className="bst-form-row">
            <div className="bst-form-group">
              <label>{t('businessServices.fieldServiceName')}</label>
              <input
                type="text"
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
                type="number"
                min="0"
                value={formData.base_price_cents}
                onChange={(e) => setFormData({ ...formData, base_price_cents: parseInt(e.target.value) || 0 })}
              />
              <small>${(formData.base_price_cents / 100).toFixed(2)}</small>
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
            <button onClick={() => setShowForm(false)} className="bst-btn-cancel" data-track="ui.b1627ffe61.2">{t('businessServices.btnCancel')}</button>
            <button onClick={handleSaveService} className="bst-btn-save" data-track="ui.b1627ffe61.3">{t('businessServices.btnSave')}</button>
          </div>
        </div>
      ) : (
        <div className="bst-services-grid">
          {services.length === 0 ? (
            <div className="bst-empty">
              <p>{t('businessServices.emptyTitle')}</p>
              <button onClick={resetForm} className="bst-btn-new-large" data-track="ui.b1627ffe61.4">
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
                  <h4>{service.name}</h4>
                  <div className="bst-service-actions">
                    <button
                      onClick={() => handleEditService(service)}
                      className="bst-btn-action"
                      aria-label={t('businessServices.ariaEdit')} data-track="ui.b1627ffe61.5"
                    >
                      <Edit2 size={16} />
                    </button>
                    <button
                      onClick={() => handleDeleteService(service.id)}
                      className="bst-btn-action delete"
                      aria-label={t('businessServices.ariaDelete')} data-track="ui.b1627ffe61.6"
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
                    <span>${(service.base_price_cents / 100).toFixed(2)}</span>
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
                {service.staff_count > 0 ? (
                  <div className="bst-staff-info">
                    {service.staff_count} {t('businessServices.staffAssigned')}
                  </div>
                ) : null}
                <ServiceBlockedTimes businessId={businessId} serviceId={service.id} />
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}

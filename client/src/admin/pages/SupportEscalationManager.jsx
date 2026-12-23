import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';
import adminApi from '../../lib/adminApi';
import toast from 'react-hot-toast';
import {
  AlertTriangle, Plus, Edit2, Trash2, RefreshCw, CheckCircle, XCircle, ChevronDown,
} from 'lucide-react';
import SupportSubNav from '../components/SupportSubNav';

// Escalation Rule Card
function EscalationRuleCard({ rule, onEdit, onDelete, onToggle }) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);

  const getPriorityColor = (priority) => {
    if (priority === 'critical') return 'text-fg-red-muted bg-red-500/11';
    if (priority === 'high') return 'text-fg-orange-muted bg-orange-500/11';
    if (priority === 'medium') return 'text-fg-yellow-muted bg-yellow-500/11';
    return 'text-fg-blue-muted bg-blue-500/11';
  };

  return (
    <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-5 hover:border-line-gray-600 transition">
      <div className="flex items-start justify-between mb-3">
        <div className="flex-1">
          <h3 className="text-fg-white font-semibold text-lg">{rule.rule_name}</h3>
          <p className="text-fg-gray-muted text-sm mt-1">{rule.description}</p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`px-3 py-1 rounded-full text-xs font-semibold ${getPriorityColor(rule.priority)}`}>
            {t(`adminSupportEscalation.priority${rule.priority.charAt(0).toUpperCase()}${rule.priority.slice(1)}`, { defaultValue: rule.priority.toUpperCase() })}
          </span>
          <button
            onClick={() => onToggle(rule.id)}
            aria-label={t('adminSupportEscalation.toggleRuleAria', { defaultValue: 'Toggle rule: {{name}}', name: rule.rule_name })}
            title={t('adminSupportEscalation.toggleRuleAria', { defaultValue: 'Toggle rule: {{name}}', name: rule.rule_name })}
            className="p-2 hover:bg-surf-gray-700 rounded-lg transition"
          >
            {rule.is_active ? (
              <CheckCircle size={18} className="text-fg-green-muted" />
            ) : (
              <XCircle size={18} className="text-fg-gray-muted" />
            )}
          </button>
        </div>
      </div>

      <button
        onClick={() => setExpanded(!expanded)}
        className="flex items-center gap-2 text-fg-gray-muted text-sm hover:text-fg-gray mb-3"
      >
        <ChevronDown size={16} className={`transition-transform ${expanded ? 'rotate-180' : ''}`} />
        {expanded ? t('adminSupportEscalation.hideDetails') : t('adminSupportEscalation.showDetails')}
      </button>

      {expanded && (
        <div className="bg-surf-gray-700/30 rounded-lg p-4 mb-4 space-y-2 text-sm">
          <div>
            <p className="text-fg-gray-muted">{t('adminSupportEscalation.triggerConditionLabel')}</p>
            <p className="text-fg-white">{rule.trigger_condition}</p>
          </div>
          <div>
            <p className="text-fg-gray-muted">{t('adminSupportEscalation.escalateToLabel')}</p>
            <p className="text-fg-white">{rule.escalate_to}</p>
          </div>
          <div>
            <p className="text-fg-gray-muted">{t('adminSupportEscalation.afterMinutesLabel')}</p>
            <p className="text-fg-white">{t('adminSupportEscalation.minutesValue', { minutes: rule.escalate_after_minutes })}</p>
          </div>
          {rule.notify_managers && (
            <div>
              <p className="text-fg-gray-muted">{t('adminSupportEscalation.managerNotificationLabel')}</p>
              <p className="text-fg-white">{t('adminSupportEscalation.managerNotificationEnabled')}</p>
            </div>
          )}
        </div>
      )}

      <div className="flex items-center gap-2 border-t border-line-gray-700 pt-3">
        <button
          onClick={() => onEdit(rule)}
          className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-surf-gray-700 hover:bg-surf-gray-600
                     text-fg-gray rounded-lg transition text-sm"
        >
          <Edit2 size={14} />
          {t('adminSupportEscalation.editButton')}
        </button>
        <button
          onClick={() => onDelete(rule.id)}
          className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-red-500/12 hover:bg-red-500/15
                     text-fg-red-muted rounded-lg transition text-sm"
        >
          <Trash2 size={14} />
          {t('adminSupportEscalation.deleteButton')}
        </button>
      </div>
    </div>
  );
}

// Escalation Rule Form Modal
function EscalationRuleModal({ rule, onClose, onSave }) {
  const { t } = useTranslation();
  const [formData, setFormData] = useState(rule || {
    rule_name: '',
    description: '',
    trigger_condition: '',
    priority: 'medium',
    escalate_to: '',
    escalate_after_minutes: 15,
    notify_managers: true,
    is_active: true,
  });

  const handleSubmit = (e) => {
    e.preventDefault();
    onSave(formData);
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
      <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl max-w-lg w-full mx-4 max-h-[90vh] overflow-y-auto">
        <div className="border-b border-line-gray-700 p-6 flex items-center justify-between sticky top-0 bg-surf-gray-800">
          <h2 className="text-fg-white font-bold text-xl">
            {rule ? t('adminSupportEscalation.modalEditTitle') : t('adminSupportEscalation.modalCreateTitle')}
          </h2>
          <button onClick={onClose} className="text-fg-gray-muted hover:text-fg-white text-2xl">×</button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label className="block text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.fieldRuleName')}</label>
            <input
              type="text"
              value={formData.rule_name}
              onChange={e => setFormData({ ...formData, rule_name: e.target.value })}
              className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-fg-white
                         focus:outline-none focus:border-line-orange-500"
              placeholder={t('adminSupportEscalation.placeholderRuleName')}
              required
            />
          </div>

          <div>
            <label className="block text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.fieldDescription')}</label>
            <textarea
              value={formData.description}
              onChange={e => setFormData({ ...formData, description: e.target.value })}
              className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-fg-white
                         focus:outline-none focus:border-line-orange-500 resize-none"
              placeholder={t('adminSupportEscalation.placeholderDescription')}
              rows="2"
            />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.fieldPriority')}</label>
              <select
                value={formData.priority}
                onChange={e => setFormData({ ...formData, priority: e.target.value })}
                className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-fg-white
                           focus:outline-none focus:border-line-orange-500"
              >
                <option value="critical">{t('adminSupportEscalation.priorityCritical')}</option>
                <option value="high">{t('adminSupportEscalation.priorityHigh')}</option>
                <option value="medium">{t('adminSupportEscalation.priorityMedium')}</option>
                <option value="low">{t('adminSupportEscalation.priorityLow')}</option>
              </select>
            </div>

            <div>
              <label className="block text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.fieldEscalateAfter')}</label>
              <input
                type="number"
                value={formData.escalate_after_minutes}
                onChange={e => setFormData({ ...formData, escalate_after_minutes: parseInt(e.target.value) })}
                className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-fg-white
                           focus:outline-none focus:border-line-orange-500"
                min="1"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.fieldTriggerCondition')}</label>
            <input
              type="text"
              value={formData.trigger_condition}
              onChange={e => setFormData({ ...formData, trigger_condition: e.target.value })}
              className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-fg-white
                         focus:outline-none focus:border-line-orange-500"
              placeholder={t('adminSupportEscalation.placeholderTriggerCondition')}
              required
            />
          </div>

          <div>
            <label className="block text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.fieldEscalateTo')}</label>
            <select
              value={formData.escalate_to}
              onChange={e => setFormData({ ...formData, escalate_to: e.target.value })}
              className="w-full px-3 py-2 bg-surf-gray-700 border border-line-gray-600 rounded-lg text-fg-white
                         focus:outline-none focus:border-line-orange-500"
              required
            >
              <option value="">{t('adminSupportEscalation.selectEscalationTarget')}</option>
              <option value="supervisor">{t('adminSupportEscalation.targetSupervisor')}</option>
              <option value="manager">{t('adminSupportEscalation.targetManager')}</option>
              <option value="director">{t('adminSupportEscalation.targetDirector')}</option>
              <option value="support_team">{t('adminSupportEscalation.targetSupportTeam')}</option>
            </select>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={formData.notify_managers}
                onChange={e => setFormData({ ...formData, notify_managers: e.target.checked })}
                className="w-4 h-4 accent-orange-500"
              />
              <span className="text-fg-gray text-sm">{t('adminSupportEscalation.notifyManagersLabel')}</span>
            </label>

            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={formData.is_active}
                onChange={e => setFormData({ ...formData, is_active: e.target.checked })}
                className="w-4 h-4 accent-orange-500"
              />
              <span className="text-fg-gray text-sm">{t('adminSupportEscalation.ruleActiveLabel')}</span>
            </label>
          </div>

          <div className="flex gap-3 pt-4 border-t border-line-gray-700">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-4 py-2 bg-surf-gray-700 hover:bg-surf-gray-600 text-fg-white rounded-lg transition"
            >
              {t('adminSupportEscalation.cancelButton')}
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg transition font-medium"
            >
              {rule ? t('adminSupportEscalation.updateRuleButton') : t('adminSupportEscalation.createRuleButton')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// Main Escalation Manager
export default function SupportEscalationManager() {
  const { t } = useTranslation();
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const { businessId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [editingRule, setEditingRule] = useState(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get('/support/escalation/rules', {
        params: { business_id: businessId },
      });
      setData(res.data);
    } catch (err) {
      console.error('Failed to load escalation rules:', err);
    }
    setLoading(false);
  }, [businessId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleEdit = (rule) => {
    setEditingRule(rule);
    setShowForm(true);
  };

  const handleSave = async (formData) => {
    try {
      if (editingRule) {
        await adminApi.put(`/support/escalation/rules/${editingRule.id}`, formData);
      } else {
        await adminApi.post('/support/escalation/rules', {
          ...formData,
          business_id: businessId,
        });
      }
      setShowForm(false);
      setEditingRule(null);
      loadData();
      toast.success(editingRule ? t('adminSupportEscalation.toastUpdated', { defaultValue: 'Escalation rule updated.' }) : t('adminSupportEscalation.toastCreated', { defaultValue: 'Escalation rule created.' }));
    } catch (err) {
      console.error('Failed to save rule:', err);
      toast.error(err?.response?.data?.error || t('adminSupportEscalation.toastSaveFailed', { defaultValue: 'Failed to save the escalation rule.' }));
    }
  };

  const handleDelete = async (ruleId) => {
    // E12: destructive action goes through the shared confirm dialog.
    const ok = await confirmDestructive({ description: t('supportAdmin.escalation.confirmDeleteRule') });
    if (!ok) return;
    try {
      await adminApi.delete(`/support/escalation/rules/${ruleId}`);
      toast.success(t('adminSupportEscalation.toastDeleted', { defaultValue: 'Escalation rule deleted.' }));
      loadData();
    } catch (err) {
      console.error('Failed to delete rule:', err);
      toast.error(err?.response?.data?.error || t('adminSupportEscalation.toastDeleteFailed', { defaultValue: 'Failed to delete the escalation rule.' }));
    }
  };

  const handleToggle = async (ruleId) => {
    try {
      await adminApi.patch(`/support/escalation/rules/${ruleId}/toggle`);
      loadData();
    } catch (err) {
      console.error('Failed to toggle rule:', err);
      toast.error(err?.response?.data?.error || t('adminSupportEscalation.toastToggleFailed', { defaultValue: 'Failed to toggle the escalation rule.' }));
    }
  };

  if (loading && !data) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="animate-spin w-8 h-8 border-4 border-line-orange-500 border-t-transparent rounded-full" />
      </div>
    );
  }

  const escalationData = data || {};
  const rules = escalationData.rules || [];
  const stats = escalationData.stats || {};

  return (
    <>
      {confirmDialog}
    <div className="p-6 max-w-7xl mx-auto">
      <SupportSubNav />
      {/* Header */}
      <div className="flex items-start justify-between mb-8">
        <div>
          <h1 className="text-fg-white font-bold text-3xl mb-2">{t('adminSupportEscalation.title')}</h1>
          <p className="text-fg-gray-muted text-sm">{t('adminSupportEscalation.subtitle')}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={loadData}
            disabled={loading}
            className="p-2.5 bg-surf-gray-700 border border-line-gray-600 text-fg-gray-muted rounded-lg
                       hover:text-fg-white transition disabled:opacity-85"
          >
            <RefreshCw size={18} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={() => {
              setEditingRule(null);
              setShowForm(true);
            }}
            className="flex items-center gap-2 px-4 py-2.5 bg-orange-600 hover:bg-surf-orange-700
                       text-fg-white rounded-lg transition font-medium"
          >
            <Plus size={18} />
            {t('adminSupportEscalation.newRuleButton')}
          </button>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mb-8">
        <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-6">
          <p className="text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.statsTotalRules')}</p>
          <p className="text-fg-white text-3xl font-bold">{stats.total_rules || 0}</p>
          <p className="text-fg-gray-muted text-xs mt-2">{t('adminSupportEscalation.activeRulesCount', { count: stats.active_rules || 0 })}</p>
        </div>

        <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-6">
          <p className="text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.statsEscalationsWeek')}</p>
          <p className="text-fg-white text-3xl font-bold">{stats.escalations_this_week || 0}</p>
          <p className="text-fg-gray-muted text-xs mt-2">{t('adminSupportEscalation.last7DaysCaption')}</p>
        </div>

        <div className="bg-surf-gray-800 border border-line-gray-700 rounded-xl p-6">
          <p className="text-fg-gray-muted text-sm mb-2">{t('adminSupportEscalation.statsAvgTime')}</p>
          <p className="text-fg-white text-3xl font-bold">{t('adminSupportEscalation.avgEscalationValue', { value: stats.avg_escalation_minutes || '–' })}</p>
          <p className="text-fg-gray-muted text-xs mt-2">{t('adminSupportEscalation.avgTimeCaption')}</p>
        </div>
      </div>

      {/* Rules List */}
      <div>
        <h2 className="text-fg-white font-bold text-xl mb-4 flex items-center gap-2">
          <AlertTriangle size={20} className="text-fg-orange-muted" />
          {t('adminSupportEscalation.rulesSectionTitle')}
        </h2>

        {rules.length === 0 ? (
          <div className="text-center py-12 bg-surf-gray-800 border border-line-gray-700 rounded-xl">
            <AlertTriangle size={40} className="mx-auto mb-3 text-fg-gray" />
            <p className="text-fg-gray-muted">{t('adminSupportEscalation.emptyState')}</p>
            <button
              onClick={() => setShowForm(true)}
              className="mt-4 px-4 py-2 bg-solid-orange hover:bg-solid-orange-hover text-on-solid rounded-lg transition"
            >
              {t('adminSupportEscalation.createFirstRuleButton')}
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {rules.map(rule => (
              <EscalationRuleCard
                key={rule.id}
                rule={rule}
                onEdit={handleEdit}
                onDelete={handleDelete}
                onToggle={handleToggle}
              />
            ))}
          </div>
        )}
      </div>

      {/* Form Modal */}
      {showForm && (
        <EscalationRuleModal
          rule={editingRule}
          onClose={() => {
            setShowForm(false);
            setEditingRule(null);
          }}
          onSave={handleSave}
        />
      )}
    </div>
    </>
  );
}

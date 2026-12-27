import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import useDestructiveConfirm from '../hooks/useDestructiveConfirm';
import adminApi from '../../lib/adminApi';
import toast from 'react-hot-toast';
import {
  Users,
  Search,
  RefreshCw,
  Eye,
  Trash2,
  ToggleLeft,
  ToggleRight,
  ShieldCheck,
  Star,
} from 'lucide-react';
import {
  SupportPageShell,
  SupportHero,
  SupportPanel,
  SupportEmptyState,
  SupportActionButton,
  SupportTag,
} from '../components/support/SupportPageChrome';

export default function SupportAgentManagement() {
  const { t } = useTranslation();
  const { confirmDestructive, dialog: confirmDialog } = useDestructiveConfirm();
  const { businessId } = useParams();
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [exactContactSearch,setExactContactSearch]=useState(false);
  const [selectedAgent, setSelectedAgent] = useState(null);

  const loadAgents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.get('/support/agents', {
        params: { business_id: businessId, search },
      });
      setAgents(res.data.agents || []);
      setExactContactSearch(res.data.contact_search?.mode==='exact_email');
    } catch (err) {
      console.error('Failed to load agents:', err);
      toast.error(err?.response?.data?.error || t('supportAdmin.agentManagement.loadFailed'));
      setAgents([]);
    } finally {
      setLoading(false);
    }
  }, [businessId, search]);

  useEffect(() => {
    loadAgents();
  }, [loadAgents]);

  const handleToggleStatus = async (agentId) => {
    try {
      await adminApi.patch(`/support/agents/${agentId}/toggle-status`);
      toast.success(t('supportAdmin.agentManagement.statusUpdated'));
      loadAgents();
    } catch (err) {
      console.error('Failed to toggle status:', err);
      toast.error(err?.response?.data?.error || t('supportAdmin.agentManagement.statusFailed'));
    }
  };

  const handleDelete = async (agentId) => {
    // E12: destructive action goes through the shared confirm dialog.
    const ok = await confirmDestructive({ description: t('supportAdmin.agentManagement.confirmDeleteAgent') });
    if (!ok) return;
    try {
      await adminApi.delete(`/support/agents/${agentId}`);
      toast.success(t('supportAdmin.agentManagement.agentDeleted'));
      loadAgents();
    } catch (err) {
      console.error('Failed to delete agent:', err);
      toast.error(err?.response?.data?.error || t('supportAdmin.agentManagement.deleteFailed'));
    }
  };

  const activeCount = agents.filter((agent) => agent.is_active).length;
  const skillCount = new Set(agents.flatMap((agent) => agent.skills || [])).size;

  return (
    <>
      {confirmDialog}
    <SupportPageShell>
      <SupportHero
        icon={Users}
        eyebrow={t('adminSupportAgents.eyebrow')}
        title={t('adminSupportAgents.title')}
        description={t('adminSupportAgents.description')}
        actions={(
          <>
            <SupportActionButton icon={RefreshCw} onClick={loadAgents} tone="secondary">
              {t('adminSupportAgents.refresh')}
            </SupportActionButton>
          </>
        )}
        stats={[
          {
            icon: Users,
            label: t('adminSupportAgents.agents'),
            value: agents.length,
            detail: t('adminSupportAgents.agentsDetail'),
          },
          {
            icon: ShieldCheck,
            label: t('adminSupportAgents.active'),
            value: activeCount,
            detail: t('adminSupportAgents.activeDetail'),
            tone: 'text-fg-green',
          },
          {
            icon: Star,
            label: t('adminSupportAgents.skillAreas'),
            value: skillCount,
            detail: t('adminSupportAgents.skillAreasDetail'),
            tone: 'text-fg-blue',
          },
          {
            icon: Search,
            label: t('adminSupportAgents.searchMode'),
            value: search ? t('adminSupportAgents.filtered') : t('adminSupportAgents.all'),
            detail: search ? t('adminSupportAgents.currentQuery', { query: search }) : t('adminSupportAgents.browsingAll'),
            tone: 'text-fg-orange',
          },
        ]}
      />

      <SupportPanel
        title={t('adminSupportAgents.rosterTitle')}
        subtitle={t('adminSupportAgents.rosterSubtitle')}
      >
        <div className="mb-5">
          <div className="relative">
            <Search size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-fg-gray-muted" />
            <input
              type="text"
              placeholder={t(exactContactSearch?'adminMessages.exactContactSearchPlaceholder':'adminSupportAgents.searchPlaceholder')}
              aria-label={t(exactContactSearch?'adminMessages.exactContactSearchPlaceholder':'adminSupportAgents.searchPlaceholder')}
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              className="w-full rounded-2xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 py-3 pl-11 pr-4 text-gray-900 dark:text-white focus:border-line-orange-500 focus:outline-none"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-16">
            <div className="animate-spin w-8 h-8 border-4 border-line-orange-500 border-t-transparent rounded-full" />
          </div>
        ) : agents.length === 0 ? (
          <SupportEmptyState
            icon={Users}
            title={t('adminSupportAgents.noAgents')}
            body={t('adminSupportAgents.noAgentsBody')}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {agents.map((agent) => (
              <div key={agent.id} className="rounded-[24px] border border-gray-200 dark:border-gray-800 bg-white/70 dark:bg-gray-900/70 p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-lg font-semibold text-gray-900 dark:text-white">{agent.name}</div>
                    <div className="mt-1 text-sm text-fg-gray-muted">{agent.email}</div>
                  </div>
                  <SupportTag tone={agent.is_active ? 'green' : 'default'}>
                    {agent.is_active ? t('adminSupportAgents.activeStatus') : t('adminSupportAgents.inactiveStatus')}
                  </SupportTag>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <SupportTag tone="blue">{agent.role}</SupportTag>
                  {(agent.skills || []).slice(0, 3).map((skill) => (
                    <SupportTag key={skill} tone="orange">{skill}</SupportTag>
                  ))}
                  {(agent.skills || []).length > 3 && (
                    <SupportTag>+{(agent.skills || []).length - 3} more</SupportTag>
                  )}
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-gray-200 dark:border-gray-800 pt-4">
                  <div className="text-xs text-fg-gray-muted">
                    {t('adminSupportAgents.chatsToday')}: <span className="text-gray-700 dark:text-gray-300">{agent.chats_today || 0}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setSelectedAgent(agent)}
                      aria-label={t('adminSupportAgents.viewAgent', { name: agent.name })}
                      title={t('adminSupportAgents.viewAgent', { name: agent.name })}
                      className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 p-2 text-fg-gray dark:text-gray-400 transition hover:text-gray-900 dark:hover:text-white"
                    >
                      <Eye size={15} />
                    </button>
                    <button
                      onClick={() => handleToggleStatus(agent.id)}
                      aria-label={t('adminSupportAgents.toggleStatus', { name: agent.name })}
                      title={t('adminSupportAgents.toggleStatus', { name: agent.name })}
                      className="rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 p-2 text-fg-gray dark:text-gray-400 transition hover:text-gray-900 dark:hover:text-white"
                    >
                      {agent.is_active ? (
                        <ToggleRight size={16} className="text-fg-green-muted" />
                      ) : (
                        <ToggleLeft size={16} className="text-fg-gray-muted" />
                      )}
                    </button>
                    <button
                      onClick={() => handleDelete(agent.id)}
                      aria-label={t('adminSupportAgents.deleteAgent', { name: agent.name })}
                      title={t('adminSupportAgents.deleteAgent', { name: agent.name })}
                      className="rounded-xl border border-red-900/40 bg-red-500/12 p-2 text-fg-red-muted transition hover:bg-red-500/12"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </SupportPanel>

      {selectedAgent && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-xl rounded-[28px] border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-gray-200 dark:border-gray-800 px-6 py-5">
              <div>
                <div className="text-xl font-semibold text-gray-900 dark:text-white">{t('adminSupportAgents.profileTitle')}</div>
                <div className="mt-1 text-sm text-fg-gray-muted">{t('adminSupportAgents.profileDescription')}</div>
              </div>
              <button onClick={() => setSelectedAgent(null)} aria-label={t('adminSupportAgents.close')} className="text-2xl text-fg-gray-muted hover:text-gray-900 dark:hover:text-white" aria-hidden="true">×</button>
            </div>
            <div className="space-y-5 px-6 py-6">
              <div>
                <div className="text-sm font-medium text-gray-900 dark:text-white">{selectedAgent.name}</div>
                <div className="mt-1 text-sm text-fg-gray-muted">{selectedAgent.email}</div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/70 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-gray-muted">{t('adminSupportAgents.chatsToday')}</div>
                  <div className="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{selectedAgent.chats_today || 0}</div>
                </div>
                <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50/70 dark:bg-gray-950/70 p-4">
                  <div className="text-xs uppercase tracking-[0.18em] text-fg-gray-muted">{t('adminSupportAgents.avgRating')}</div>
                  <div className="mt-2 text-2xl font-semibold text-gray-900 dark:text-white">{selectedAgent.avg_rating || '-'}</div>
                </div>
              </div>

              <div>
                <div className="mb-2 text-sm font-medium text-gray-700 dark:text-gray-300">{t('adminSupportAgents.skillCoverage')}</div>
                <div className="flex flex-wrap gap-2">
                  {(selectedAgent.skills || []).map((skill) => (
                    <SupportTag key={skill} tone="orange">{skill}</SupportTag>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </SupportPageShell>
    </>
  );
}

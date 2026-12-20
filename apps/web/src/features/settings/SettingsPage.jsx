import { useCallback, useEffect, useState } from 'react';
import { PERMISSIONS } from '@supplysense/contracts';
import { auditApi, orgApi, warehousesApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { formatDateTime, humanizeLabel } from '../../utils/format.js';
import { DataTable, PageHeader, Tabs } from '../../components/ui/index.js';
import { AppearanceTab } from './AppearanceTab.jsx';
import { OrganizationTab } from './OrganizationTab.jsx';
import { WarehousesTab } from './WarehousesTab.jsx';
import { MembersTab } from './MembersTab.jsx';
import { AccountTab } from './AccountTab.jsx';

export function SettingsPage() {
  useDocumentTitle('Settings');
  const { organization, can } = useAuth();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState('appearance');
  const [showArchivedWh, setShowArchivedWh] = useState(false);
  const [state, setState] = useState({ warehouses: [], members: [], auditLogs: [] });

  const loadData = useCallback(async () => {
    try {
      const [whRes, mRes, aRes] = await Promise.all([
        warehousesApi.list(showArchivedWh),
        can(PERMISSIONS.MEMBERS_READ) ? orgApi.listMembers() : Promise.resolve(null),
        can(PERMISSIONS.AUDIT_READ) ? auditApi.list(40) : Promise.resolve(null),
      ]);
      setState({
        warehouses: whRes?.items || [],
        members: mRes?.items || [],
        auditLogs: aRes?.items || [],
      });
    } catch (err) {
      toast.error(err.message);
    }
  }, [can, showArchivedWh, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const tabs = [
    { id: 'appearance', label: 'Appearance' },
    { id: 'organization', label: 'Organization' },
    { id: 'warehouses', label: 'Warehouses', count: state.warehouses.length },
    ...(can(PERMISSIONS.MEMBERS_READ) ? [{ id: 'members', label: 'Members & Roles', count: state.members.length }] : []),
    ...(can(PERMISSIONS.AUDIT_READ) ? [{ id: 'audit', label: 'Audit Logs', count: state.auditLogs.length }] : []),
    { id: 'account', label: 'Account' },
  ];

  return (
    <div>
      <PageHeader title="Settings" subtitle="Manage appearance, organization configuration, warehouses, RBAC members, preferences, and audit trail." />
      <Tabs activeTab={activeTab} onChange={setActiveTab} tabs={tabs} ariaLabel="Settings sections" />

      {activeTab === 'appearance' && <AppearanceTab />}
      {activeTab === 'organization' && <OrganizationTab />}
      {activeTab === 'warehouses' && (
        <WarehousesTab
          warehouses={state.warehouses}
          showArchived={showArchivedWh}
          onToggleShowArchived={setShowArchivedWh}
          onChanged={loadData}
        />
      )}
      {activeTab === 'members' && <MembersTab members={state.members} onChanged={loadData} />}
      {activeTab === 'audit' && (
        <DataTable
          caption="Append-only organization audit log"
          columns={[
            { key: 'createdAt', label: 'Timestamp', render: (r) => formatDateTime(r.createdAt, organization?.timezone) },
            { key: 'user', label: 'Actor', render: (r) => r.user?.name || 'System' },
            { key: 'action', label: 'Action', render: (r) => humanizeLabel(r.action) },
            { key: 'entityType', label: 'Entity', render: (r) => humanizeLabel(r.entityType) },
          ]}
          rows={state.auditLogs}
        />
      )}
      {activeTab === 'account' && <AccountTab />}
    </div>
  );
}

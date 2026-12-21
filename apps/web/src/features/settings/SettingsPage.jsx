import { useCallback, useEffect, useState } from 'react';
import { PERMISSIONS } from '@supplysense/contracts';
import { auditApi, orgApi, warehousesApi } from '../../api/endpoints.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useToast } from '../../context/ToastContext.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { PageHeader, Tabs } from '../../components/ui/index.js';
import { AppearanceTab } from './AppearanceTab.jsx';
import { OrganizationTab } from './OrganizationTab.jsx';
import { WarehousesTab } from './WarehousesTab.jsx';
import { MembersTab } from './MembersTab.jsx';
import { AuditLogsTab } from './AuditLogsTab.jsx';
import { AccountTab } from './AccountTab.jsx';

export function SettingsPage() {
  useDocumentTitle('Settings');
  const { can } = useAuth();
  const toast = useToast();
  const [activeTab, setActiveTab] = useState('appearance');
  const [showArchivedWh, setShowArchivedWh] = useState(false);
  const [state, setState] = useState({ warehouses: [], members: [], auditTotal: 0 });

  const loadData = useCallback(async () => {
    try {
      const [whRes, mRes, aRes] = await Promise.all([
        warehousesApi.list(showArchivedWh),
        can(PERMISSIONS.MEMBERS_READ) ? orgApi.listMembers() : Promise.resolve(null),
        can(PERMISSIONS.AUDIT_READ) ? auditApi.list({ limit: 1 }) : Promise.resolve(null),
      ]);
      setState({
        warehouses: whRes?.items || [],
        members: mRes?.items || [],
        auditTotal: aRes?.pagination?.total || 0,
      });
    } catch (err) {
      toast.error(err.message);
    }
  }, [can, showArchivedWh, toast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleAuditTotal = useCallback((total) => {
    setState((prev) => (prev.auditTotal === total ? prev : { ...prev, auditTotal: total }));
  }, []);

  const tabs = [
    { id: 'appearance', label: 'Appearance' },
    { id: 'organization', label: 'Organization' },
    { id: 'warehouses', label: 'Warehouses', count: state.warehouses.length },
    ...(can(PERMISSIONS.MEMBERS_READ) ? [{ id: 'members', label: 'Members & Roles', count: state.members.length }] : []),
    ...(can(PERMISSIONS.AUDIT_READ) ? [{ id: 'audit', label: 'Audit Logs', count: state.auditTotal }] : []),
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
      {activeTab === 'audit' && <AuditLogsTab onTotalChange={handleAuditTotal} />}
      {activeTab === 'account' && <AccountTab />}
    </div>
  );
}

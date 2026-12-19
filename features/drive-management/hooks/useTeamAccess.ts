'use client';

import { useCallback, useEffect, useState } from 'react';
import { triggerBrowserCsvDownload } from '@/lib/utils';
import {
  exportTeamAccessAction,
  getDriveOverviewAction,
  getEmployeeAccessDetailsAction,
  getTeamAccessAction,
  revokeFolderPermissionAction,
} from '../actions';
import type {
  DriveIntegrationStatusDTO,
  EmployeeAccessDetailsDTO,
  MatrixPermissionCapabilityKey,
  TeamAccessResultDTO,
  TeamMemberAccessStatus,
} from '../types';

export interface TeamAccessFilterState {
  search: string;
  departmentId: string;
  roleName: string;
  accessStatus: TeamMemberAccessStatus | 'ALL';
  clientId: string;
  permissionType: MatrixPermissionCapabilityKey | 'ALL';
}

const DEFAULT_TEAM_FILTERS: TeamAccessFilterState = {
  search: '',
  departmentId: 'ALL',
  roleName: 'ALL',
  accessStatus: 'ALL',
  clientId: 'ALL',
  permissionType: 'ALL',
};

export function useTeamAccess() {
  const [filters, setFilters] = useState<TeamAccessFilterState>(DEFAULT_TEAM_FILTERS);
  const [data, setData] = useState<TeamAccessResultDTO | null>(null);
  const [integration, setIntegration] = useState<DriveIntegrationStatusDTO | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [employeeDetails, setEmployeeDetails] = useState<EmployeeAccessDetailsDTO | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const fetchTeam = useCallback(async (activeFilters: TeamAccessFilterState) => {
    setLoading(true);
    setError(null);
    const teamRes = await getTeamAccessAction({
      ...activeFilters,
    });
    if (teamRes.ok) {
      setData(teamRes.data);
    } else {
      setError(teamRes.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    let active = true;
    void getDriveOverviewAction().then((overviewRes) => {
      if (active && overviewRes.ok) {
        setIntegration(overviewRes.data.integration);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchTeam(filters);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchTeam, filters]);

  const updateFilter = useCallback(
    <K extends keyof TeamAccessFilterState>(key: K, value: TeamAccessFilterState[K]) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    []
  );

  const resetFilters = useCallback(() => {
    setFilters(DEFAULT_TEAM_FILTERS);
  }, []);

  const refresh = useCallback(async () => {
    await fetchTeam(filters);
    if (selectedUserId) {
      const detailsRes = await getEmployeeAccessDetailsAction({ userId: selectedUserId });
      if (detailsRes.ok) {
        setEmployeeDetails(detailsRes.data);
      }
    }
  }, [fetchTeam, filters, selectedUserId]);

  const openEmployeeDetails = useCallback(async (userId: string) => {
    setSelectedUserId(userId);
    setDetailsLoading(true);
    const res = await getEmployeeAccessDetailsAction({ userId });
    if (res.ok) {
      setEmployeeDetails(res.data);
    } else {
      setError(res.error);
    }
    setDetailsLoading(false);
  }, []);

  const closeEmployeeDetails = useCallback(() => {
    setSelectedUserId(null);
    setEmployeeDetails(null);
  }, []);

  const revokeAllEmployeeGrants = useCallback(
    async (assignmentIds: string[], userId: string) => {
      if (assignmentIds.length === 0) return;
      const results = await Promise.all(
        assignmentIds.map((assignmentId) =>
          revokeFolderPermissionAction({ permissionId: assignmentId })
        )
      );
      const failed = results.find((r) => !r.ok);
      if (failed && !failed.ok) {
        setError(failed.error);
        return;
      }
      setNotice(`Revoked ${assignmentIds.length} active folder assignment(s).`);
      await Promise.all([
        fetchTeam(filters),
        getEmployeeAccessDetailsAction({ userId }).then((refreshed) => {
          if (refreshed.ok) {
            setEmployeeDetails(refreshed.data);
          }
        }),
      ]);
    },
    [fetchTeam, filters]
  );

  const exportCsv = useCallback(async () => {
    setExporting(true);
    setError(null);
    const res = await exportTeamAccessAction({ ...filters });
    setExporting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    triggerBrowserCsvDownload(res.data.csvContent, res.data.filename);
    setNotice(`Exported ${res.data.rowCount} team access records to CSV.`);
  }, [filters]);

  return {
    filters,
    setFilters,
    updateFilter,
    resetFilters,
    data,
    integration,
    loading,
    error,
    setError,
    notice,
    setNotice,
    refresh,
    selectedUserId,
    employeeDetails,
    detailsLoading,
    openEmployeeDetails,
    closeEmployeeDetails,
    revokeAllEmployeeGrants,
    exporting,
    exportCsv,
  };
}

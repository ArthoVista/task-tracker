'use client';

import { useCallback, useEffect, useState } from 'react';
import { triggerBrowserCsvDownload } from '@/lib/utils';
import {
  assignFolderPermissionAction,
  exportPermissionMatrixAction,
  getDriveOverviewAction,
  getPermissionDetailsAction,
  getPermissionMatrixAction,
  revokeFolderPermissionAction,
} from '../actions';
import type {
  DriveIntegrationStatusDTO,
  DrivePermissionCapabilities,
  DrivePermissionStatus,
  MatrixPermissionCapabilityKey,
  MatrixViewMode,
  PermissionDetailsDTO,
  PermissionMatrixEntryDTO,
  PermissionMatrixResultDTO,
} from '../types';

export interface MatrixFilterState {
  viewMode: MatrixViewMode;
  searchEmployee: string;
  searchClient: string;
  departmentId: string;
  roleName: string;
  clientId: string;
  folderId: string;
  status: DrivePermissionStatus | 'NONE' | 'ALL';
  permissionType: MatrixPermissionCapabilityKey | 'ALL';
  sourceType: 'DIRECT' | 'INHERITED' | 'EXPLICIT_OVERRIDE' | 'ALL';
  page: number;
  pageSize: number;
}

const DEFAULT_FILTERS: MatrixFilterState = {
  viewMode: 'employee',
  searchEmployee: '',
  searchClient: '',
  departmentId: 'ALL',
  roleName: 'ALL',
  clientId: 'ALL',
  folderId: 'ALL',
  status: 'ALL',
  permissionType: 'ALL',
  sourceType: 'ALL',
  page: 1,
  pageSize: 25,
};

export function usePermissionMatrix(initialViewMode?: MatrixViewMode) {
  const [filters, setFilters] = useState<MatrixFilterState>({
    ...DEFAULT_FILTERS,
    viewMode: initialViewMode ?? 'employee',
  });
  const [data, setData] = useState<PermissionMatrixResultDTO | null>(null);
  const [integration, setIntegration] = useState<DriveIntegrationStatusDTO | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [details, setDetails] = useState<PermissionDetailsDTO | null>(null);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const fetchMatrix = useCallback(async (activeFilters: MatrixFilterState) => {
    setLoading(true);
    setError(null);
    const matrixRes = await getPermissionMatrixAction({
      ...activeFilters,
    });
    if (matrixRes.ok) {
      setData(matrixRes.data);
    } else {
      setError(matrixRes.error);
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
      void fetchMatrix(filters);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchMatrix, filters]);

  const updateFilter = useCallback(
    <K extends keyof MatrixFilterState>(key: K, value: MatrixFilterState[K]) => {
      setFilters((prev) => ({
        ...prev,
        [key]: value,
        ...(key !== 'page' && key !== 'pageSize' ? { page: 1 } : {}),
        ...(key === 'clientId' ? { folderId: 'ALL' } : {}),
      }));
    },
    []
  );

  const resetFilters = useCallback(() => {
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      viewMode: prev.viewMode,
    }));
  }, []);

  const refresh = useCallback(async () => {
    await fetchMatrix(filters);
  }, [fetchMatrix, filters]);

  const openDetails = useCallback(
    async (
      entry: PermissionMatrixEntryDTO,
      capability: MatrixPermissionCapabilityKey | null = null
    ) => {
      setDetailsLoading(true);
      setDetails({
        entry,
        clickedCapability: capability,
        capabilityAllowed: capability
          ? entry.effectiveCapabilities[
              capability === 'VIEW'
                ? 'canView'
                : capability === 'UPLOAD'
                  ? 'canUpload'
                  : capability === 'EDIT'
                    ? 'canEdit'
                    : capability === 'DOWNLOAD'
                      ? 'canDownload'
                      : capability === 'DELETE'
                        ? 'canDelete'
                        : 'canShare'
            ]
          : entry.effectiveCapabilities.canView,
      });
      const res = await getPermissionDetailsAction({
        userId: entry.userId,
        folderId: entry.folderId,
        capability,
      });
      if (res.ok) {
        setDetails(res.data);
      }
      setDetailsLoading(false);
    },
    []
  );

  const closeDetails = useCallback(() => {
    setDetails(null);
  }, []);

  const saveEntryCapabilities = useCallback(
    async (input: {
      clientId: string;
      folderId: string;
      userId: string;
      capabilities: DrivePermissionCapabilities;
      inheritChildren: boolean;
      isOverride: boolean;
      expiresAt: string | null;
    }) => {
      const res = await assignFolderPermissionAction({
        clientId: input.clientId,
        folderIds: [input.folderId],
        userId: input.userId,
        capabilities: input.capabilities,
        inheritChildren: input.inheritChildren,
        isOverride: input.isOverride,
        expiresAt: input.expiresAt,
      });
      if (!res.ok) {
        setError(res.error);
        return false;
      }
      setNotice('Folder permission updated successfully.');
      await fetchMatrix(filters);
      const refreshedDetail = await getPermissionDetailsAction({
        userId: input.userId,
        folderId: input.folderId,
        capability: details?.clickedCapability ?? null,
      });
      if (refreshedDetail.ok) {
        setDetails(refreshedDetail.data);
      }
      return true;
    },
    [details?.clickedCapability, fetchMatrix, filters]
  );

  const revokeEntry = useCallback(
    async (assignmentId: string, userId: string, folderId: string) => {
      const res = await revokeFolderPermissionAction({ permissionId: assignmentId });
      if (!res.ok) {
        setError(res.error);
        return false;
      }
      setNotice('Folder permission revoked.');
      await fetchMatrix(filters);
      const refreshedDetail = await getPermissionDetailsAction({
        userId,
        folderId,
        capability: details?.clickedCapability ?? null,
      });
      if (refreshedDetail.ok) {
        setDetails(refreshedDetail.data);
      } else {
        setDetails(null);
      }
      return true;
    },
    [details?.clickedCapability, fetchMatrix, filters]
  );

  const exportCsv = useCallback(async () => {
    setExporting(true);
    setError(null);
    const res = await exportPermissionMatrixAction({
      ...filters,
    });
    setExporting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    triggerBrowserCsvDownload(res.data.csvContent, res.data.filename);
    setNotice(`Exported ${res.data.rowCount} filtered permission rows to CSV.`);
  }, [filters]);

  return {
    filters,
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
    details,
    detailsLoading,
    openDetails,
    closeDetails,
    saveEntryCapabilities,
    revokeEntry,
    exporting,
    exportCsv,
  };
}

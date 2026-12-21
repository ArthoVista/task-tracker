import type { PermissionKey } from '@/types';

export type MarketingPermissionKey = Extract<PermissionKey, `marketing.${string}`>;

export type MarketingPlatformType =
  | 'GOOGLE_ADS'
  | 'META_ADS'
  | 'LINKEDIN_ADS'
  | 'ORGANIC'
  | 'OTHER';

export type MarketingCampaignStatusType =
  | 'DRAFT'
  | 'ACTIVE'
  | 'PAUSED'
  | 'COMPLETED'
  | 'ARCHIVED';

export type MarketingAccountStatusType =
  | 'PENDING'
  | 'CONNECTED'
  | 'EXPIRED'
  | 'ERROR'
  | 'DISCONNECTED';

export type MarketingSyncStatusType =
  | 'PENDING'
  | 'RUNNING'
  | 'COMPLETED'
  | 'PARTIAL'
  | 'FAILED';

export type MarketingAttributionModelType = 'FIRST_TOUCH' | 'LAST_TOUCH';

export type MarketingLeadStageType =
  | 'NEW'
  | 'QUALIFIED'
  | 'CONVERTED'
  | 'LOST'
  | 'UNKNOWN';

export interface MarketingRouteSpec {
  key:
    | 'overview'
    | 'campaigns'
    | 'google-ads'
    | 'meta-ads'
    | 'website-traffic'
    | 'leads'
    | 'utm-builder'
    | 'budget'
    | 'reports'
    | 'integrations'
    | 'settings';
  label: string;
  href: string;
  requiredPermission: MarketingPermissionKey;
  description: string;
}

export interface MarketingPortalContextDTO {
  workspaceId: string;
  workspaceName: string;
  userId: string;
  userName: string;
  userEmail: string;
  userInitials: string;
  avatarColor: string;
  roleName: string;
  isAdmin: boolean;
  grantedPermissions: MarketingPermissionKey[];
  currency: string;
  schemaPendingSync?: boolean;
}

export interface MarketingManagerOptionDTO {
  id: string;
  name: string;
  email: string;
  roleTitle: string;
}

export interface MarketingClientOptionDTO {
  id: string;
  name: string;
  code: string;
}

export interface MarketingCampaignDTO {
  id: string;
  workspaceId: string;
  code: string;
  name: string;
  description: string;
  platform: MarketingPlatformType;
  objective: string;
  status: MarketingCampaignStatusType;
  externalCampaignId: string | null;
  platformAccountId: string | null;
  platformAccountName: string | null;
  budgetPaise: number;
  currency: string;
  startDate: string;
  endDate: string | null;
  targetAudience: string;
  landingPageUrl: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
  managerId: string | null;
  managerName: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  // Aggregated real performance stats
  impressions: number;
  reach: number;
  clicks: number;
  actualSpendPaise: number;
  leadsCount: number;
  qualifiedLeadsCount: number;
  conversionsCount: number;
  attributedRevenuePaise: number;
  budgetUtilizationPct: number | null;
  cplPaise: number | null;
  cpaPaise: number | null;
  conversionRatePct: number | null;
  roasRatio: number | null;
  roiPct: number | null;
}

export interface MarketingCampaignMetricDTO {
  id: string;
  campaignId: string;
  campaignCode: string;
  campaignName: string;
  platform: MarketingPlatformType;
  metricDate: string;
  impressions: number;
  reach: number;
  clicks: number;
  spendPaise: number;
  leadsCount: number;
  conversionsCount: number;
  revenuePaise: number;
  sourceType: string;
  adExternalId: string;
  adName: string;
}

export interface MarketingAttributionDTO {
  id: string;
  workspaceId: string;
  campaignId: string | null;
  campaignCode: string | null;
  campaignName: string | null;
  platform: MarketingPlatformType | null;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmTerm: string;
  utmContent: string;
  landingPage: string;
  referrer: string;
  attributionModel: MarketingAttributionModelType;
  leadStage: MarketingLeadStageType;
  externalLeadId: string | null;
  externalLeadName: string;
  crmDealId: string | null;
  driveClientId: string | null;
  driveClientName: string | null;
  ownerId: string | null;
  ownerName: string | null;
  attributedRevenuePaise: number;
  leadCreatedDate: string;
  createdAt: string;
}

export interface MarketingPlatformAccountDTO {
  id: string;
  workspaceId: string;
  platform: MarketingPlatformType;
  accountName: string;
  externalAccountId: string;
  managerAccountId: string | null;
  facebookPageId: string | null;
  facebookPageName: string | null;
  currency: string;
  status: MarketingAccountStatusType;
  oauthScope: string;
  appReviewTier: string;
  hasTokenStored: boolean;
  tokenExpiresAt: string | null;
  lastSyncedAt: string | null;
  lastSyncStatus: MarketingSyncStatusType | null;
  lastSyncError: string;
  connectedByName: string | null;
  createdAt: string;
}

export interface MarketingSyncLogDTO {
  id: string;
  platformAccountId: string | null;
  accountName: string | null;
  platform: MarketingPlatformType;
  syncType: string;
  status: MarketingSyncStatusType;
  idempotencyKey: string;
  campaignsSynced: number;
  metricsUpserted: number;
  adsSynced: number;
  errorSummary: string;
  rateLimitInfoJson: string;
  triggeredByName: string | null;
  startedAt: string;
  completedAt: string | null;
}

export interface MarketingActivityLogDTO {
  id: string;
  campaignId: string | null;
  actorId: string | null;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  targetLabel: string;
  metadataJson: string;
  createdAt: string;
}

export interface MarketingBudgetRowDTO {
  id: string;
  campaignId: string;
  campaignCode: string;
  campaignName: string;
  platform: MarketingPlatformType;
  status: MarketingCampaignStatusType;
  periodMonth: string;
  plannedBudgetPaise: number;
  actualSpendPaise: number;
  remainingBudgetPaise: number;
  dailySpendPaise: number;
  monthlySpendPaise: number;
  leadsCount: number;
  conversionsCount: number;
  attributedRevenuePaise: number;
  cplPaise: number | null;
  cpaPaise: number | null;
  roasRatio: number | null;
  roiPct: number | null;
}

export interface MarketingKpiSummaryDTO {
  totalCampaigns: number;
  activeCampaigns: number;
  pausedCampaigns: number;
  totalBudgetPaise: number;
  totalAdSpendPaise: number;
  totalImpressions: number;
  totalReach: number;
  totalClicks: number;
  totalLeads: number;
  newLeads: number;
  qualifiedLeads: number;
  convertedLeads: number;
  lostLeads: number;
  unattributedLeads: number;
  totalConversions: number;
  attributedRevenuePaise: number;
  cplPaise: number | null;
  cpaPaise: number | null;
  conversionRatePct: number | null;
  roasRatio: number | null;
  roiPct: number | null;
}

export interface MarketingTrendPointDTO {
  date: string;
  spendPaise: number;
  impressions: number;
  clicks: number;
  leads: number;
  conversions: number;
  revenuePaise: number;
}

export interface MarketingPlatformComparisonDTO {
  platform: MarketingPlatformType;
  campaignCount: number;
  plannedBudgetPaise: number;
  actualSpendPaise: number;
  impressions: number;
  clicks: number;
  leadsCount: number;
  conversionsCount: number;
  attributedRevenuePaise: number;
  cplPaise: number | null;
  cpaPaise: number | null;
  roasRatio: number | null;
  roiPct: number | null;
}

export interface PlatformConnectionReadinessDTO {
  platform: 'GOOGLE_ADS' | 'META_ADS' | 'SALES_CRM';
  label: string;
  envConfigured: boolean;
  oauthConfigured: boolean;
  missingEnvKeys: string[];
  connectedAccountsCount: number;
  status: 'CONNECTED' | 'PENDING_OAUTH' | 'CONFIGURATION_REQUIRED';
  statusDetail: string;
  requirementsNotice: string;
}

export interface MarketingOverviewDataDTO {
  context: MarketingPortalContextDTO;
  dateFrom: string;
  dateTo: string;
  platformFilter: string;
  kpis: MarketingKpiSummaryDTO;
  trends: MarketingTrendPointDTO[];
  platformBreakdown: MarketingPlatformComparisonDTO[];
  topCampaigns: MarketingCampaignDTO[];
  attentionCampaigns: Array<{
    campaign: MarketingCampaignDTO;
    reason: string;
  }>;
  recentActivities: MarketingActivityLogDTO[];
  readiness: PlatformConnectionReadinessDTO[];
}

export interface MarketingCampaignListResponseDTO {
  context: MarketingPortalContextDTO;
  items: MarketingCampaignDTO[];
  totalCount: number;
  page: number;
  pageSize: number;
  managers: MarketingManagerOptionDTO[];
  accounts: MarketingPlatformAccountDTO[];
}

export interface MarketingCampaignDetailResponseDTO {
  context: MarketingPortalContextDTO;
  campaign: MarketingCampaignDTO;
  metrics: MarketingCampaignMetricDTO[];
  attributions: MarketingAttributionDTO[];
  budgets: MarketingBudgetRowDTO[];
  activities: MarketingActivityLogDTO[];
  managers: MarketingManagerOptionDTO[];
}

export interface MarketingLeadsOverviewResponseDTO {
  context: MarketingPortalContextDTO;
  attributionModel: MarketingAttributionModelType;
  summary: {
    totalLeads: number;
    newLeads: number;
    qualifiedLeads: number;
    convertedLeads: number;
    lostLeads: number;
    unknownStageLeads: number;
    unattributedLeads: number;
    leadConversionRatePct: number | null;
    costPerLeadPaise: number | null;
    totalSpendPaise: number;
  };
  items: MarketingAttributionDTO[];
  totalCount: number;
  page: number;
  pageSize: number;
  byCampaign: Array<{
    campaignId: string | null;
    campaignLabel: string;
    totalLeads: number;
    qualifiedLeads: number;
    convertedLeads: number;
    revenuePaise: number;
  }>;
  bySource: Array<{
    source: string;
    medium: string;
    totalLeads: number;
    convertedLeads: number;
    revenuePaise: number;
  }>;
  campaigns: Array<{ id: string; code: string; name: string }>;
  clients: MarketingClientOptionDTO[];
  managers: MarketingManagerOptionDTO[];
  crmReadiness: PlatformConnectionReadinessDTO;
}

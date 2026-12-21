import { prisma } from '@/lib/prisma';
import { inspectEmailConfig } from '@/features/finance/services/email.service';
import { inspectWhatsAppConfig } from '@/features/finance/services/whatsapp.service';
import type { PlatformIntegrationReadinessDTO } from '../types';

export interface IntegrationEnvironmentInput {
  env?: Record<string, string | undefined>;
  driveIntegrationStatus?: string | null;
  whatsappDeliveryCount?: number;
  emailDeliveryCount?: number;
}

/**
 * Computes sanitized integration readiness for Marketing & Analytics platforms.
 * Security guarantee: strictly inspects presence/state booleans only and NEVER
 * returns API tokens, OAuth access/refresh tokens, webhook secrets, or private keys.
 */
export function evaluateMarketingIntegrationReadiness(
  input: IntegrationEnvironmentInput = {}
): PlatformIntegrationReadinessDTO[] {
  const env = input.env ?? process.env;
  const waStatus = inspectWhatsAppConfig(env);
  const emailStatus = inspectEmailConfig(env);

  const hasMetaAds = Boolean(
    env.META_ADS_ACCESS_TOKEN?.trim() && env.META_AD_ACCOUNT_ID?.trim()
  );
  const hasGoogleAds = Boolean(
    env.GOOGLE_ADS_CLIENT_ID?.trim() &&
      env.GOOGLE_ADS_CLIENT_SECRET?.trim() &&
      env.GOOGLE_ADS_REDIRECT_URI?.trim()
  );
  const hasGa4 = Boolean(
    env.GA4_PROPERTY_ID?.trim() || env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim()
  );

  const driveStatus = input.driveIntegrationStatus ?? 'NOT_CONNECTED';

  return [
    {
      id: 'meta_ads',
      platformName: 'Meta Ads (Facebook / Instagram)',
      category: 'ADVERTISING',
      connectionStatus: hasMetaAds ? 'CONFIGURATION_REQUIRED' : 'NOT_IMPLEMENTED',
      supportsMarketingAttribution: false,
      summary: hasMetaAds
        ? 'Environment keys detected, but MarketingCampaign / AdSpend sync services and Prisma models are not implemented.'
        : 'Not connected. No Meta Marketing API client or campaign spend ingestion model exists in ArthoVista.',
      availableSignals: [],
      missingPrerequisites: [
        'MarketingCampaign & MarketingAdSpend Prisma models',
        'Meta Marketing API connector (META_ADS_ACCESS_TOKEN, META_AD_ACCOUNT_ID)',
      ],
    },
    {
      id: 'google_ads',
      platformName: 'Google Ads',
      category: 'ADVERTISING',
      connectionStatus: 'CONFIGURATION_REQUIRED',
      supportsMarketingAttribution: true,
      summary: hasGoogleAds
        ? 'Google Ads OAuth client variables detected. Complete OAuth authorization and select a target customer account to activate sync.'
        : 'Google Ads OAuth client & GAQL sync are implemented. Configure Google Ads OAuth credentials in the server environment to connect.',
      availableSignals: [],
      missingPrerequisites: hasGoogleAds
        ? ['Complete OAuth authorization via /marketing/google-ads']
        : [
            'GOOGLE_ADS_CLIENT_ID, GOOGLE_ADS_CLIENT_SECRET & GOOGLE_ADS_REDIRECT_URI',
            'MARKETING_ENCRYPTION_KEY (recommended dedicated 64-hex key)',
          ],
    },
    {
      id: 'google_analytics',
      platformName: 'Google Analytics (GA4)',
      category: 'WEB_ANALYTICS',
      connectionStatus: hasGa4 ? 'CONFIGURATION_REQUIRED' : 'NOT_IMPLEMENTED',
      supportsMarketingAttribution: false,
      summary: hasGa4
        ? 'Measurement key detected, but GA4 Data API reporting & UTM persistence models are not implemented.'
        : 'Not connected. No GA4 tracking script, UTM capture table, or Data API sync exists.',
      availableSignals: [],
      missingPrerequisites: [
        'GA4 Data API credentials (GA4_PROPERTY_ID / service account)',
        'Lead & DriveClient UTM attribution capture fields',
      ],
    },
    {
      id: 'whatsapp_cloud',
      platformName: 'WhatsApp Business Cloud API',
      category: 'MESSAGING',
      connectionStatus: waStatus.isConfigured
        ? 'CONFIGURED_LIMITED_SCOPE'
        : waStatus.status === 'CONFIGURATION_REQUIRED'
          ? 'CONFIGURATION_REQUIRED'
          : 'NOT_CONFIGURED',
      supportsMarketingAttribution: false,
      summary: waStatus.isConfigured
        ? 'Configured strictly for Finance Payment Reminders (`FinanceReminderDelivery`). Does not support inbound lead capture or ad campaign attribution.'
        : 'Finance WhatsApp reminder adapter exists, but server credentials are not configured; serves payment reminders only.',
      availableSignals: [
        `Finance WhatsApp delivery logs (${input.whatsappDeliveryCount ?? 0} workspace records)`,
      ],
      missingPrerequisites: waStatus.isConfigured
        ? ['Inbound lead / marketing campaign broadcast schema (CrmLead / MarketingCampaign)']
        : [
            ...waStatus.missingVars,
            'Marketing campaign / lead attribution schema (currently Finance reminders only)',
          ],
    },
    {
      id: 'email_relay',
      platformName: 'Transactional Email Relay (Resend / Webhook)',
      category: 'MESSAGING',
      connectionStatus: emailStatus.isConfigured
        ? 'CONFIGURED_LIMITED_SCOPE'
        : emailStatus.status === 'CONFIGURATION_REQUIRED'
          ? 'CONFIGURATION_REQUIRED'
          : 'NOT_CONFIGURED',
      supportsMarketingAttribution: false,
      summary: emailStatus.isConfigured
        ? 'Configured strictly for Finance billing & payment reminders. Marketing newsletter/drip analytics are not implemented.'
        : 'Finance email reminder adapter exists, but provider credentials are not configured.',
      availableSignals: [
        `Finance Email delivery logs (${input.emailDeliveryCount ?? 0} workspace records)`,
      ],
      missingPrerequisites: emailStatus.isConfigured
        ? ['Email marketing campaign & open/click attribution tables']
        : emailStatus.missingVars,
    },
    {
      id: 'google_drive',
      platformName: 'Google Drive Workspace Sync',
      category: 'STORAGE',
      connectionStatus:
        driveStatus === 'CONNECTED'
          ? 'CONNECTED'
          : driveStatus === 'CONFIGURATION_REQUIRED'
            ? 'CONFIGURATION_REQUIRED'
            : 'NOT_CONFIGURED',
      supportsMarketingAttribution: false,
      summary:
        driveStatus === 'CONNECTED'
          ? 'Connected for Client Document Storage (`DriveClient` / `DriveFolder`). Storage sync only — no advertising or analytics data.'
          : 'Client document storage sync module; does not provide marketing or ad spend signals.',
      availableSignals: [`DriveGoogleIntegration status: ${driveStatus}`],
      missingPrerequisites: [],
    },
  ];
}

export async function queryMarketingIntegrationReadiness(
  workspaceId: string
): Promise<PlatformIntegrationReadinessDTO[]> {
  const [driveIntegration, whatsappDeliveryCount, emailDeliveryCount] =
    await Promise.all([
      prisma.driveGoogleIntegration.findUnique({
        where: { workspaceId },
        // Strict secret isolation: select ONLY non-secret status metadata
        select: { status: true },
      }),
      prisma.financeReminderDelivery.count({
        where: { workspaceId, channel: 'WHATSAPP' },
      }),
      prisma.financeReminderDelivery.count({
        where: { workspaceId, channel: 'EMAIL' },
      }),
    ]);

  return evaluateMarketingIntegrationReadiness({
    driveIntegrationStatus: driveIntegration?.status ?? 'NOT_CONNECTED',
    whatsappDeliveryCount,
    emailDeliveryCount,
  });
}

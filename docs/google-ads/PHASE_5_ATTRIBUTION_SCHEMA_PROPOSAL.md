# Phase 5 — Attribution Schema Proposal (NO MIGRATION EXECUTED)

> Scope: **Google Ads API v26 + ArthoVista Website (`https://arthovista.com/`) + Existing ArthoVista CRM**  
> **Explicitly excluded:** GA4, GTM, and `gaClientId` are out of scope for Phase 5.

## 1. Current `MarketingAttribution` Model Coverage
Already present in `prisma/schema.prisma`:
- `workspaceId`, `campaignId`
- `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`, `utmContent`
- `landingPage`, `referrer`
- `attributionModel`, `leadStage`
- `externalLeadId`, `externalLeadName`, `crmDealId`, `driveClientId`, `ownerId`
- `attributedRevenue`, `leadCreatedDate`
- Unique duplicate-protection constraint: `@@unique([workspaceId, externalLeadId, attributionModel])`

## 2. Proposed Schema Additions (Await Explicit Approval)
Add the following nullable fields and indexes to `model MarketingAttribution`:

```prisma
model MarketingAttribution {
  // ...existing fields unchanged...

  // Phase 5 website click-ID & source fields (nullable, consent-compliant)
  gclid             String?
  gbraid            String?
  wbraid            String?
  leadSource        String?

  // ...existing constraints...
  @@index([workspaceId, gclid])
  @@index([workspaceId, gbraid])
  @@index([workspaceId, wbraid])
  @@index([workspaceId, leadSource])
}
```

> **Note:** `gaClientId` is intentionally **NOT** included in this phase.

## 3. Website Attribution Capture Checklist (`https://arthovista.com/`)
Ensure the public website form submission handler persists (in consent-compliant `sessionStorage` / first-party storage across navigation) and posts to `POST /api/marketing/attribution/ingest` with Bearer `MARKETING_ATTRIBUTION_WEBHOOK_SECRET`:
- `utmSource`, `utmMedium`, `utmCampaign`, `utmTerm`, `utmContent`
- `gclid`, `gbraid`, `wbraid` (once approved in schema)
- `landingPage` (initial entry URL)
- `referrer`
- `leadCreatedDate` (ISO `YYYY-MM-DD`)
- `externalLeadId` (unique ID per form submission for duplicate prevention)
- `externalLeadName` (non-PII reference label)

Never fabricate missing attribution identifiers or collect unnecessary personal information.

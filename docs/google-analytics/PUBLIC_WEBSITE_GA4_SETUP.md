# Public Website (`https://arthovista.com`) GA4 Tracking Setup Guide

> **Important:** `task-tracker` does **not** contain the public `arthovista.com` frontend source code.
> Therefore, `task-tracker/app/layout.tsx` was **intentionally NOT modified** so internal Task Tracker users are never tracked in your public website GA4 property.

---

## 1. Environment Variable on the Public Website (`arthovista.com`)

```env
NEXT_PUBLIC_GA_MEASUREMENT_ID=G-XXXXXXXXXX
```

*(Public tracking ID only — never place `GA4_PROPERTY_ID`, OAuth secrets, or refresh tokens in the frontend.)*

---

## 2. Consent-Aware `gtag.js` Setup (Next.js App Router)

Add this client component inside the **`arthovista.com`** repository (`components/GoogleAnalytics.tsx`):

```tsx
'use client';

import Script from 'next/script';
import { usePathname, useSearchParams } from 'next/navigation';
import { useEffect, useRef } from 'react';

const MEASUREMENT_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID;

declare global {
  interface Window {
    gtag?: (...args: unknown[]) => void;
    dataLayer?: unknown[];
  }
}

export function GoogleAnalytics() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const lastTrackedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!MEASUREMENT_ID || typeof window.gtag !== 'function') return;
    const query = searchParams?.toString();
    const url = query ? `${pathname}?${query}` : pathname;
    if (lastTrackedRef.current === url) return; // avoid duplicate page_view
    lastTrackedRef.current = url;
    window.gtag('event', 'page_view', { page_path: url });
  }, [pathname, searchParams]);

  if (!MEASUREMENT_ID) return null;

  return (
    <>
      <Script
        src={`https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`}
        strategy="afterInteractive"
      />
      <Script id="ga4-init" strategy="afterInteractive">
        {`
          window.dataLayer = window.dataLayer || [];
          function gtag(){dataLayer.push(arguments);}
          window.gtag = gtag;
          gtag('consent', 'default', {
            analytics_storage: 'granted',
            ad_storage: 'denied',
            ad_user_data: 'denied',
            ad_personalization: 'denied'
          });
          gtag('js', new Date());
          gtag('config', '${MEASUREMENT_ID}', { send_page_view: false });
        `}
      </Script>
    </>
  );
}
```

- Uses `send_page_view: false` + `lastTrackedRef` to prevent duplicate SPA page views.
- Initializes Consent Mode defaults cleanly.

---

## 3. Server-Side GA4 Data API Setup Inside `task-tracker`

Implemented in:
- [client.ts](file:///Users/lalit-m4/arthovista/task-tracker/features/business-analytics/lib/ga4/client.ts) — `runReport` v1beta client supporting all 15 metrics/dimensions + `today | 7d | 30d | 90d | custom` date ranges.
- [route.ts](file:///Users/lalit-m4/arthovista/task-tracker/app/api/analytics/ga4/route.ts) — Admin-protected endpoint (`requireAdmin()`, `Cache-Control: no-store`).

To activate live reporting in `task-tracker`:
1. Enable **Google Analytics Data API** in Google Cloud Console (`ArthoVista Task Tracker`).
2. Add independent GA4 OAuth env vars (leaving Google Drive & Google Ads OAuth untouched):
   - `GA4_PROPERTY_ID` (numeric property ID from GA4 Admin → Property Settings)
   - `GA4_CLIENT_ID`
   - `GA4_CLIENT_SECRET`
   - `GA4_REDIRECT_URI`
   - `GA4_REFRESH_TOKEN` (authorized with read-only scope `https://www.googleapis.com/auth/analytics.readonly`)

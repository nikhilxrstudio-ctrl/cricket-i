# DASHBOARD OVERVIEW DUPLICATE API FIX REPORT

**Date:** 2026-12-18  
**File Modified:** `frontend/src/api/client.ts` & `frontend/src/pages/OverviewPage.tsx`

## 1. Root Cause
- `apiGet` previously issued a fresh `fetch()` on every call without tracking in-flight promises.
- Under React 18 `StrictMode` (development) or rapid component remounts, `OverviewPage` mounted twice and fired **2 concurrent** `GET /api/dashboard/overview` requests.

## 2. Fix Implemented
- Added `inFlightGets = new Map<string, Promise<unknown>>()` in `frontend/src/api/client.ts` so concurrent identical `GET` requests share a single network `fetch()` promise.
- Preserved React 18 `StrictMode` (not disabled).
- Verified in browser Network tab: **1** `GET /api/dashboard/overview` request on initial load (`200 OK`).

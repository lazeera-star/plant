# Known Browser & OS Limits for Offline Reminders & Sync

This document summarizes the real-world platform behavior for PLANTIFY's Background Sync outbox flushing and offline local fallback reminders.

## 1. Offline Local Fallback Reminders (Chrome, Edge, Brave, Firefox)
- **Closed-browser limit**: Chromium removed the experimental `NotificationTriggers` API (`showTrigger: new TimestampTrigger(...)`). As a result, **no web application can guarantee exact-minute local notifications if the device is offline AND all browser tabs + background service workers have been force-closed by the OS**.
- **Battery & Doze throttling**: Android Doze mode and desktop sleep states suspend JavaScript timers (`setInterval`) in background pages.
- **How PLANTIFY mitigates this**:
  - Pre-fetches the next **7 days** of pending tasks into IndexedDB (`scheduledReminders` table in `plantify_offline_v1`).
  - Evaluates due reminders whenever the app tab wakes, regains visibility, or receives a Service Worker message (`SYNC_OFFLINE_REMINDERS`), honoring the user's configured notification quiet hours (`quietHoursStart`–`quietHoursEnd`).

## 2. Apple Safari / iOS & iPadOS
- **Home Screen install required**: iOS/iPadOS 16.4+ only exposes the `Notification` API to PWAs installed via **Share -> Add to Home Screen**. Standard Safari browser tabs do not support installed notification behavior on iOS.
- **Background Sync API (`SyncManager`)**: Not supported in Safari/WebKit. PLANTIFY automatically falls back to flushing the IndexedDB `outbox` on every window `online` event, app launch, and manual `"Sync Outbox Now"` tap.

## 3. Firefox Notification Action Buttons
- Desktop and Android Firefox display standard local notifications reliably, though interactive action buttons (`"Done"`, `"Snooze 1h"`) may fall back to opening the PLANTIFY Today view on click depending on OS notification center support (e.g., macOS vs Windows/Android).

## 4. Offline Outbox Conflict Policy
- **CareTask status/time conflicts**: Resolved deterministically using **Last-Write-Wins (LWW)** by client/server update timestamp, with completion precedence (`completed > skipped > snoozed > overdue > pending`) on exact ties.
- **Care logs (`taskHistory`, `plantHealthHistory`, `weatherAdjustmentLogs`)**: Resolved via **union + deduplication merge**, preserving every unique log created offline across devices and merging newer mutable fields.

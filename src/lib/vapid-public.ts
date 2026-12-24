import { DEFAULT_SITE_URL } from './site-url.ts';

// Kunci publik VAPID Web Push Chika POS F&B (aman dipublikasikan; pasangan
// private-nya HANYA ada di env server VAPID_PRIVATE_KEY).
// PUSH_APP_ID membedakan subscription antar aplikasi karena Firebase
// project dipakai bersama: subscription retail tidak boleh dikirimi
// server F&B (kunci VAPID berbeda) dan sebaliknya.
export const VAPID_PUBLIC_KEY =
  'BE_2V3yvFRh9VJTMisfsiVRQ2zZ6qCXeLrmCBvv8TmawmMSaCs-4WKvbOXwpHSZcXI65Ckbbh7ulO2ouFHZAd1E';
export const PUSH_APP_ID = 'fnb';
export const VAPID_SUBJECT = DEFAULT_SITE_URL;

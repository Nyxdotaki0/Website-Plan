# Public launch — legal footer restoration (December 10, 2026)

- Restored full legal/community/help footer on Home, Explore, Creators, Gallery, Dashboard, Account Settings, Admin, Notifications, Messages, Login (including Create Account), Profile Setup and password recovery.
- Chat uses a compact expandable footer with the same content and keyboard dismissal; hidden while the mobile keyboard is open. The fixed viewport and composer are preserved.
- The footer stays excluded from full-screen editor and creation routes. The Profile Studio overlay hides the Account Settings footer while open.
- Reset password uses the same pure DOM footer module without loading the persistent Supabase client or changing recovery validation. Direct unauthorized recovery visits still redirect as before.
- Existing policy version, acceptance storage, guest access flags, authentication and database schema are unchanged. No new migration required.
- Updated cache-busting version for shared legal module/style references.

Verification: 134 Node tests passed (`node --test tests/*.test.mjs`); Chromium local HTML/CSS fixtures checked 13 pages at 320, 390, 768, 1440px (52 layouts), with chat composer bounds, disclosure dismissal, keyboard hiding and profile studio hiding. These tests use local static markup and no live authentication; test real signed-in navigation and a recovery email on the preview deployment.

# Public launch — public viewer footer restoration (December 10, 2026)

- The shared legal footer is now available on world, comic, literature and profile viewer pages regardless of the public guest flag. Visibility is independent of access permissions; authentication and content privacy are unchanged.
- Full-screen comic reading, literature focus reading and placement studio overlays hide the footer while active. Editing routes and Profile Studio retain their previous footer exclusions.
- Updated shared legal asset cache keys. Policy version and acceptance are unchanged; no database migration or service configuration is needed.
- Verification: 135 Node tests passed; 16 local Chromium layout checks passed at 320, 390, 768 and 1440 pixels using static HTML/CSS fixtures, including overlay hiding and restoration. Live authenticated content and real preview navigation were not tested.

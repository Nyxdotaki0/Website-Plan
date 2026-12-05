# Stage B source inventory (static audit)

Counts are textual matches, not verified coverage or unique call sites. This is a migration planning aid; runtime data and hosted schema must be audited separately. The ZIP does not replace any legacy object URL.

| File | getPublicUrl calls | Common image fields | Layout/image keys |
|---|---:|---:|---:|
| `account-settings.html` | 2 | 19 | 56 |
| `addition.html` | 0 | 2 | 0 |
| `admin.js` | 0 | 2 | 0 |
| `chat.html` | 1 | 8 | 7 |
| `comic.html` | 0 | 6 | 5 |
| `create-addition.html` | 1 | 2 | 2 |
| `create-world.html` | 1 | 1 | 2 |
| `creator-gallery-item.html` | 1 | 21 | 45 |
| `creator-gallery-studio.html` | 1 | 9 | 26 |
| `creator-gallery.html` | 1 | 24 | 41 |
| `creator-privacy-gaurd.js` | 0 | 3 | 0 |
| `creator-privacy-guard.js` | 0 | 3 | 0 |
| `creators.js` | 0 | 3 | 0 |
| `dashboard.js` | 0 | 6 | 1 |
| `edit-addition.html` | 1 | 10 | 3 |
| `edit-comic-overhaul.js` | 0 | 0 | 1 |
| `edit-comic.html` | 1 | 22 | 39 |
| `edit-draft-manager.js` | 0 | 3 | 3 |
| `edit-literature.html` | 1 | 24 | 28 |
| `edit-world.html` | 6 | 28 | 12 |
| `gallery.js` | 0 | 1 | 0 |
| `home.js` | 0 | 9 | 0 |
| `literature.html` | 0 | 5 | 6 |
| `messages.html` | 0 | 3 | 0 |
| `nullverse-content-cards.js` | 0 | 10 | 3 |
| `nullverse-data.js` | 0 | 16 | 6 |
| `nullverse-progress.js` | 0 | 3 | 0 |
| `nullverse-shell.js` | 0 | 2 | 0 |
| `preview.html` | 0 | 11 | 31 |
| `profile.html` | 0 | 23 | 50 |
| `world-additions.html` | 0 | 2 | 0 |
| `world.html` | 0 | 4 | 6 |

Legacy artwork buckets: avatars, banners, creator-gallery, creator-proof-gallery, profiles, world-backgrounds, world-card-images, world-covers, world-images, world-index-images, world-section-card-images. Chat and evidence are not part of this pilot.

Each bucket requires a manifest of object references, owner IDs and visibility, including nested JSON, before it can be privatized.

# Third-party libraries, served with the app

Copied unchanged from their npm packages on 20 Dec 2026, so the app no longer
depends on outside CDNs at run time and always runs the exact versions it was
tested with (the database library used to load "the latest 2.x" from
jsDelivr, which could change underneath the app).

| File | Package | Licence |
|---|---|---|
| supabase-js-2.120.1.min.js | @supabase/supabase-js 2.120.1, dist/umd/supabase.js | MIT (LICENSE-supabase-js.txt) |
| msal-browser-3.30.0.min.js | @azure/msal-browser 3.30.0, lib/msal-browser.min.js | MIT (LICENSE-msal-browser.txt) |
| leaflet-1.9.4/ | leaflet 1.9.4, dist/leaflet.js, leaflet.css, images/ | BSD-2-Clause (leaflet-1.9.4/LICENSE.txt) |

To update one: `npm pack <package>@<version>`, copy the same file(s) in under
a new versioned name, change the script/link tag in index.html, test, and
delete the old copy.

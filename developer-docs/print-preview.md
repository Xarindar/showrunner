# Local print preview

The original preview runs in the real Showrunner app and the existing Jazzr print-preview worktree. It creates no checkout, payment, WHCC configured product, or lab submission. Customers pay shipping on package prints.

## Review routes

- Jazzr: `http://localhost:5173/jazz/prints`
- Products → WHCC print products: `http://localhost:3100/admin/modules/products`
- Content → Prints: `http://localhost:3100/admin/modules/content/prints`
- Settings → WHCC: `http://localhost:3100/admin/modules/settings/whcc`
- Client selection: use the `print-local-access` record's private `/proofs/{accessToken}` link. The browser test reads it locally without hard-coding the capability in source.

Showrunner uses the existing local admin account and isolated `jazz_showrunner_local` PostgreSQL database. Jazzr runs from `../jazz-whcc-prints-preview`, with ignored `.env.local` pointing to this Showrunner instance. The original `../jazz` working tree is untouched.

## Data and boundaries

`PrintArtwork` records explicitly opt public portfolio media into the print collection. Offers default to unpublished. The public API rechecks media privacy/deletion, studio, public publication and absence of private/client gallery links on every request, and returns only CARD preview routes, offered options and USD retail cents. Only JPEG/PNG/WebP assets on server storage, S3 or R2 are eligible, because those drivers generate preview bytes. Repository/external URL fallbacks cannot expose an original through the collection. Drafts and client photographs are excluded. Saved offers use revision checks.

`GalleryPrintPlan` holds the gallery's studio-owned package snapshot, offered options, included quantities and separate included/extra selections. New galleries created from a paid package with `attributes.printOptions` and `attributes.printAllowances` snapshot those terms inside the existing gallery creation transaction. For this pass, the package fixture supplies these terms; there is no new package-design UI. Existing session-booking packages without a print snapshot keep their existing photo-selection behavior.

Client reads and saves reuse the current proof-link/package checks. Saves recheck active access, client/studio/gallery ownership and available private photo IDs, lock the gallery, check the plan revision, enforce each included allowance and calculate extra prices from stored terms. The strict request schema rejects submitted prices. Saving prints does not finalize digital selections or reserve/pay for an order. A later order flow must revalidate terms before charging.

`WhccConnection` stores only an AES-256-GCM encrypted key, mock status, verification time and revision, scoped to the current studio. Encryption derives a studio-specific key and authenticates the studio ID. Set a strong server-only `WHCC_CREDENTIAL_ENCRYPTION_KEY`, or use the existing strong `AUTH_SECRET`. Keep that encryption secret stable. Neither stored ciphertext nor plaintext returns to the page. Setup requires the existing `settings:update` permission, available to studio owners/admins. Replacing a connection requires successful validation and the current revision; failed tests preserve the previous connection. Disconnect deletes the stored credential.

The test credential check uses `GET https://apis-stage.whcc.com/api/v1/discovery` with bearer authorization and `WHCC-API-Version: 2026-10`. Validation requires read-only catalog access. Redirects and timeouts fail closed. Upstream error bodies/headers are discarded.

Reference: [WHCC API](https://www.whcc.com/developer/docs/api/) and [API key security](https://www.whcc.com/developer/docs/api/api-key-security/), checked December 1, 2026. The offered sizes/finishes are local retail configuration, not a downloaded WHCC catalog. Mapping and availability require later verification with Jasmine's test account.

## Local fixtures and checks

Run `node .tmp/run-jazz-local.cjs scripts/seed-local-prints.cjs` in the primary Showrunner checkout. The seed refuses any database except the existing loopback `jazz_showrunner_local` database. It uses only namespaced local records, existing public local portfolio assets and generated synthetic private photos; it does not overwrite existing offers/selections or create admin accounts. It adds two published offers, one draft, a synthetic paid-package entitlement (no payment transaction), two included 5×7 Lustre prints, priced extras, and revoked/expired access fixtures. WHCC stays disconnected.

Local mock buttons require `LOCAL_PRINT_TEST_MODE=1`, development mode and that exact local database. They generate a synthetic value on the server and pass mocked discovery responses through the same validator. They never require a key or call WHCC. Production disables them regardless of the flag.

Unit/regression checks: `node node_modules/tsx/dist/cli.mjs --test test/prints.test.ts test/client-gallery-actions.test.ts test/portfolio-proof-client.test.ts`.

Real-app browser check: `node .tmp/run-jazz-local.cjs test/prints-local-browser.mjs`, with `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH` pointing to an installed Playwright/Chromium. It verifies desktop and mobile publication/pricing, repeated toasts inside dialogs, mocked connect/failure/replace/disconnect, saved choices, unchanged digital selection, and server rejections. It restores fixture state and leaves WHCC disconnected. Screenshots go to ignored `.tmp/prints-review/`.

No real WHCC credential was used for verification. Actual account connectivity, WHCC product mapping, shipping/tax, payments and lab ordering remain unverified or intentionally outside this pass.

## Storefront and product setup

Products opens the WHCC print catalog for Jazzr and manages fixed USD prices and product configurations. Settings → WHCC owns the default studio markup. Content → Prints sets the order of published photos and assigns product options. Legacy per-artwork prices are preserved. Product templates, layout and pricing have independent lifecycles.

The shared wizard distributes the photographed WHCC examples and a searchable index of the 129 official hosted templates to Jazzr. Provenance is in `clients/print-preview/mockups`. Prepared photos have openings for the selected artwork. The labeled examples have fixed physical sizes. Photo crop uses the selected aspect ratio. No customer image leaves the page to render an example.

### Production checkout

A verified WHCC configuration from Products is required for public checkout. Lab-built items are validated and priced against the customer's address before payment. Fixed retail prices override the studio markup. Shipping is charged to the customer and retail tax follows the studio commerce settings. The provider receives a time-limited HTTPS link to print-resolution artwork after the customer requests a shipping quote.

Studio owners connect their live account in Settings → WHCC. The live key is encrypted per site, stored separately from staging, and used only in production with a public HTTPS `NEXT_PUBLIC_APP_URL`. Production uses the studio’s connected live payment provider. A confirmed payment submits the immutable quoted basket to WHCC with the Showrunner order ID as its idempotency key. The stored reference acknowledges a WHCC submission rather than a shipment. Test credentials in WHCC settings only use the staging catalog.

Private gallery selections remain a saved package request. A live account test and package checkout require additional verification before launch.

## Hosted print editing

When live public checkout is connected, dynamic WHCC offers open the hosted editor with Jazzr’s selected artwork. The local fixture enables the same flow using the staging connection. WHCC returns to Showrunner's HTTPS callback, which consumes the short-lived return token and sends the browser back to the Jazzr print shop. Jazzr reviews and quotes the configured item WHCC saved. Fixed offers and private package selections continue through their existing flows.

The callback defaults to the HTTPS origin of `NEXT_PUBLIC_APP_URL`. For local staging tests, set `WHCC_EDITOR_CALLBACK_ORIGIN=https://127.0.0.1:3443` and run `node scripts/whcc-local-callback.mjs <tls-key.pem> <tls-cert.pem>` alongside Showrunner on port 3100. Use a locally trusted certificate for `127.0.0.1` and keep the private key outside version control. The listener binds only to loopback and forwards only the editor return route. The browser test follows WHCC's actual HTTPS redirect.

Saved designs are added to the cart once per editor session. The cart persists in the browser tab through another editor visit or a reload. Showrunner revalidates every design for the studio, quotes the entire basket together, and records each print as its own checkout line.

For a hosted test shop with the website preview gate enabled, set the server-only `WHCC_TEST_PREVIEW_SITE_ID` to the studio's ID and connect its WHCC Test key. This routes that studio to WHCC staging and disables live payments and submissions. Artwork IDs prefixed `print-sandbox-` are available only while the hosted test shop is enabled.

Run `node test/whcc-editor-browser.mjs` with the local Showrunner/Jazzr instances and the existing `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH` options. The flow covers two saved prints, cart persistence, callback authorization and replay, one test shipping quote, cancellation, and removal.

## Studio print orders from Media

A studio owner or admin can open File details for a JPEG, PNG or WebP in Media and choose Order prints. The action requires a verified live WHCC connection and a public HTTPS Showrunner origin. Set the optional default under Settings → WHCC → Studio shipping address. A different shipping address applies only to that order. WHCC chooses the least costly shipping method it offers for the destination.

Showrunner lists print and wall art types from the studio's live WHCC catalog. The selected type opens WHCC's hosted editor with the Media photo loaded. The editor owns product options, size, crop and quantity. A single-use return token reconnects the design to the studio administrator who opened it. The Showrunner review then offers the default studio address or a one-time shipping address and uses WHCC's wholesale quote, including shipping, available tax, and other lab charges. WHCC can reprice when it places the order, and bills the connected WHCC account. Studio orders use their own records and do not enter customer checkout.

Showrunner keeps a reference for each confirmed submission attempt. On an interrupted response, Check status looks up the same reference. Retry same order reuses the original request and idempotency key while the quote remains current. The submission status distinguishes WHCC receipt from placement and shipping. Original media is served via an expiring, site- and file-scoped delivery URL for WHCC's production window.

Run `node --import tsx --test test/studio-print-orders.test.mjs` to verify wholesale quoting, tenant and administrator scope, signed image delivery, and interrupted submission recovery with a provider double. Run `node test/media-library-browser.mjs --studio-print-only` with Playwright and Chromium to check the desktop and mobile dialogs with simulated WHCC responses.

# Install the website content editor

Showrunner owns the Puck editor, media picker, permissions, validation and publication. The center canvas loads the client's actual website. Content changes use the site's own markup and rendering code; clients cannot insert, delete, duplicate or drag page sections.

1. Register a trusted manifest in `clients/content-manifests.ts`, bound to the site's ID. Set `previewUrl` to the website origin and declare each page's ID, path and label.
2. Declare the approved blocks and their editable fields. `presentation.selector` identifies the existing section in the website. For an existing HTML template, a `strip` block contains fixed `texts`, `images` and `links` rows; `presentation.bindings` maps payload paths to approved selectors and text or `src`, `alt`, `href`, `background` updates. Set `fixedRows: true` to lock row identity and order. Do not accept selectors or manifests from client save requests.
3. Copy `public/showrunner-content.js` into the client's static assets and load it before the site's content integration. Give its script tag `data-editor-origins` containing the exact permitted Showrunner origin. The site's frame policy must allow that origin. No authentication cookies or private API keys are passed to the website.
4. Fetch published content from `/api/public/v1/content/studio?page=PAGE_ID` with the site's existing publishable key. Dispatch `showrunner:content` with the response's `data` after the site's own initial renderer finishes. Assign the startup promise to `window.showrunnerContentReady`.
5. For richer blocks, listen for `showrunner:render`. Its `detail.blocks` contains changed blocks; use the same renderer for published and preview content. Service references are resolved by Showrunner. Keep the website's configured layout and order intact.

The bridge activates editing only inside an iframe with `?showrunner-editor=1`, and validates the parent origin and window on every message. It waits for the document and content startup before connecting. Draft messages only change the iframe; authenticated server actions publish approved payload fields with revision checks. Menus and same-page anchors retain native behavior. Links outside editable content (including navigation menus) request a page switch through the parent editor, which accepts only registered pages on the preview origin and preserves draft state. Content buttons still select their section; form submission remains disabled. Keyboard users can select sections with Tab/Enter or the section list.

Cottage616 is the first adapter: `clients/cottage616/page-strips.json` records the existing template bindings; the server adapter reads existing hero slides and reviews without replacing legacy data. Keep those selectors in sync when changing its template. Its `scripts/integrations/showrunner/editor.js` must match the shared SDK when installing an upgrade.

For local integration checks only, `CONTENT_PREVIEW_URL` can override Cottage616's preview origin and `SHOWRUNNER_BUILD_DIR` can isolate a second dev server's build output. Local previews still need an approved public API origin. Do not broaden production origin checks for testing.

The same-tab editor mode replaces dashboard navigation with a left section list and inspector. Exit editor restores navigation while retaining drafts during the visit. On phones, the preview fills the workspace beneath a compact page/publish bar. A persistent bottom card slides up from its visible heading to reveal a half-height editing sheet; selected sections show only their settings, with Back, Expand/Reduce, and Close controls. Closing slides the same card below the viewport, leaving its heading visible and retaining its fields and scroll position. Undo, redo, and the public-site link live in the mobile actions menu. The inspector groups controls by visual item. Put images first within each group, followed by its title, caption and button. `editorGroups` maps existing strip payload paths to these groups without changing stored content or public bindings. Image previews are accessible picker buttons with a hover/focus hint.

Hover outlines the nearest editable text/image binding, and clicking opens that exact inspector field centered in the editing pane. Custom renderers can annotate elements with `data-sr-field="slides.0.title"` (or another approved payload path). The parent validates the path against editable fields and resolves array positions to stable row IDs before focusing the control and selecting text. Annotate nested text separately from its image container so the most specific element wins.

Use `slideshow` for a header carousel: clients may append/remove slides within its minimum/maximum limits while the page section remains fixed. The Cottage adapter reads legacy header arrays into the new slide shape until first publication. Button destinations offer registered pages and active services; configure `booking.path` and optional `profilesByCategory` to produce slug-based links. The booking client resolves the slug, then uses its existing earliest-availability lookup without selecting a time or creating a booking.

Client-facing fields omit alternative text and internal location IDs while retaining them in stored payloads and image rendering. SEO blocks remain available to the public renderer but are omitted from the visual editor.

Header slides store `imagePositionX` and `imagePositionY` (0–100, default 50), and `imageZoom` (1–3, default 1). The framing dialog lets owners drag or keyboard-adjust a crop over the original image. The bridge reports each slideshow's actual preview aspect ratio in trusted `frames` messages so the dialog matches the current viewport. Render the image with cover, matching percentage object-position and transform-origin, and scale by imageZoom inside an overflow-hidden container. Cottage serves FULL previews normally and HERO previews for large screens, high-density screens, or zoomed crops. Source resolution still limits available detail. Publishing uses the shared admin toast system; confirmations clear after at least five seconds and errors remain until dismissed.

For catalog-bound service/product cards, see [Showcase cards](showcase-cards.md). Configure a dedicated showcase host; owners add cards within that approved section while page sections stay fixed.

Image rows and image-bearing blocks share the header framing fields. The bridge measures bound `src` images and renderer images annotated with `data-sr-field`, using stable row IDs for inspector measurements. Custom renderers must annotate every image with its payload path; framing is applied after synchronous `showrunner:render` handlers. Images must sit in a clipping container. Responsive layouts retain their site-owned proportions.

Featured/showcase rows store `imageSource` (`service` or `custom`) and `useServiceFraming` (default true). Empty custom images stay empty. Independent framing of an inherited photo continues tracking the service photo, using its full preview. Catalog photos and crops remain authoritative until overridden. Service booking framing is stored in `Service.imageFraming`; deploy the included migration before running the upgraded server. Selecting/replacing/removing a booking photo resets its previous crop. Saves require scheduling permission, tenant ownership and a matching service revision.

Configure optional `booking.profileLabels` alongside `profilesByCategory` to give the service picker business names without changing booking routing. Service tags power its tag filter. The Cottage event panel may select services from either business.

Service Media preserves `imageUrl`, `mediaAssetId` and `imageFraming` as the square booking photo. The additive `20261021120000_service_media` migration adds a rectangular asset and framing plus gallery asset references. `/api/public/v1/services` retains its existing image fields and adds `media.square` and `media.rectangular`, each with a URL, aspect ratio and framing. Gallery assets are stored for later use and are not automatically published. Apply migrations before starting the upgraded server.

The Jazzr booking page requests `/api/public/v1/services?include=sessionPhotos`. Only a site with the registered Jazzr admin domain can return `media.gallery`. The list contains public service photos in the editor's order, excluding the main and rectangular photos. Other integrations retain the original response.

## Optional random portfolio photos

Client adapters may opt image sections into `allowRandomPhotos`. Their image rows store `photoMode` as `selected` or `random`; absent/empty values retain the chosen or inherited image. The inspector offers Photo selection beside the existing media picker and framing control. Switching to random keeps the chosen URL and crop for switching back. Sites resolve random photos from their existing public portfolio API, never private/client galleries. Public renderers must honor selected photos and framing at every viewport and only sample when `photoMode` is `random`.

Jazzr enables this on its two session spreads, booking-callout photo, and a fixed photo block per published public collection. Collection blocks use stable gallery IDs and inherit the gallery cover until customized. There are no new gallery/database fields; selection, crops, mobile overrides, revisions, and publication use the existing Content storage.

## Mobile overrides

Studio payloads may include `mobileOverrides`, a sparse list of `{ path, value }` changes. List paths use stable row IDs rather than indices. Photo changes retain source and crop together. Desktop updates retain overrides; removing an override restores inheritance. Structural list edits override that list, subject to the same fixed-row, ordering, and size constraints. Save validation checks both resolved variants, including catalog/service ownership and revision conflicts. No database migration is required.

The public API returns the desktop `payload` and an optional fully resolved `mobilePayload` per block. Business metadata similarly includes optional `mobileBusiness`; integrations that render it outside the bridge must select it at the same breakpoint. The shared bridge selects mobile content at `(max-width: 720px)` and reapplies content when that breakpoint changes. Custom renderers continue consuming `showrunner:render`; they receive the selected payload. Update the client bridge and its script cache version with the editor rollout. The editor's mobile preview explicitly resolves mobile overrides before sending drafts; physical phones open in mobile editing mode. Original payloads without overrides keep their existing behavior.

## Service category lists

Use a `serviceCategories` block with `source: "categories"` for an approved
category section. Its payload contains `heading` and `items` rows with stable
`id` and catalog `categoryId` (the public category slug). The Content inspector
adds/removes selections using the site's active booking catalog. Names, photos
and descriptions stay in the catalog; public content and drafts resolve those
same fields through `resolveServiceCategories`. Missing catalog entries are
omitted publicly, duplicate/foreign references cannot be published, and an empty
selection is intentional. The public website renders the resolved list and uses
`booking.path?category=SLUG`; its booking adapter must support that parameter.
Jazzr's adapter binds to its registered admin domain because standalone
installations share the default site ID. It initializes unpublished defaults
from the current catalog without writing to client content.

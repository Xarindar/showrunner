# Local Jazzr booking data

This seed is restricted to PostgreSQL on localhost/127.0.0.1 with the exact database name `jazz_showrunner_local`. It never runs against the normal application database or a hosted database.

The local environment lives in ignored `.env.local`. Set `DATABASE_URL`, `AUTH_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `NEXT_PUBLIC_APP_URL=http://localhost:3100`, `MEDIA_DRIVER=SERVER_ASSETS`, and `SHOWRUNNER_BUILD_DIR=.next-jazz-local`. Leave email, remote storage, payment, and external integration credentials empty. Apply the existing migrations before seeding:

```powershell
node --env-file=.env.local node_modules/prisma/build/index.js migrate deploy
node --env-file=.env.local --import tsx scripts/seed-jazzr-local.ts ../jazz
node --env-file=.env.local node_modules/next/dist/bin/next dev --webpack --port 3100 --hostname 127.0.0.1
```

The seed adds a local owner on first run, 3 published albums with the existing 72 Jazzr photos, 4 booking categories, 5 sessions, package choices, an extra-photo add-on, booking terms, a photographer and daily availability. Existing fixture records are preserved on reruns; this is not a database reset. It copies photos to ignored `.media-assets` and writes an ignored `.env.development.local` in the Jazzr checkout to point its Vite client at this local backend. Start Jazzr with `npm run dev` on port 5173.

Use `Free local test session` to avoid charges after checkout readiness is configured. For local end-to-end tests, set `LOCAL_BOOKING_TEST_MODE=true` in ignored `.env.local`. This enables checkout only in development, for the exact isolated database and a localhost app. Paid fixture bookings open the existing billing page with a clearly labeled simulation button; it uses the shared settlement code to record the simulated payment and confirm the booking. No provider credentials or external checkout calls are used. Production and other databases retain the normal connected-provider requirement. The normal priced sessions exercise package/extra-photo selection; `Approval request test` exercises manual approval. Addresses ending in `.test` are synthetic. No email workers or live checkout integrations are configured.

The public publishable key is scoped to local browser origins and scheduling/content/gallery APIs. Secrets, environment files, local database files and copied media storage must stay out of Git.

The fixture catalog also includes image-backed extra photos and outfit changes, plus a text-only priority-editing extra. These are local test offerings. The public add-on screen supports optional photos, saved 3:2 framing, explicit add/remove controls, a desktop sticky summary and a mobile total bar. Skipping extras prompts once per booking; removing an added item requires confirmation and does not change the selection until confirmed.

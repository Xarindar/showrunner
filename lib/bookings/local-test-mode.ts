export function localBookingTestEnabled(siteId: string, env = process.env) {
  if (env.NODE_ENV !== "development" || env.LOCAL_BOOKING_TEST_MODE !== "true" || siteId !== "site") return false;
  try {
    const database = new URL(env.DATABASE_URL || "");
    const app = new URL(env.NEXT_PUBLIC_APP_URL || "");
    return ["localhost", "127.0.0.1"].includes(database.hostname) &&
      database.pathname === "/jazz_showrunner_local" &&
      ["localhost", "127.0.0.1"].includes(app.hostname);
  } catch { return false; }
}

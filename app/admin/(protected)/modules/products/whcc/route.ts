import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";

export function GET(request: NextRequest) {
  const ref = request.nextUrl.searchParams.get("ref");
  const query = new URLSearchParams();
  if (ref) query.set("ref", ref);
  redirect(`/admin/modules/settings/whcc${query.size ? "?" + query : ""}`);
}

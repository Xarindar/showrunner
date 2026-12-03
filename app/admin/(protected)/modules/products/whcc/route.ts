import { redirect } from "next/navigation";
import type { NextRequest } from "next/server";

export function GET(request: NextRequest) {
  const ref = request.nextUrl.searchParams.get("ref");
  const query = new URLSearchParams({ view: "whcc" });
  if (ref) query.set("ref", ref);
  redirect(`/admin/modules/products?${query}`);
}

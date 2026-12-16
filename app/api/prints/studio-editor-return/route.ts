
import type { NextRequest } from "next/server";
import { acceptStudioPrintEditorReturn } from "@/lib/prints/studio-editor";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  try {
    const path = await acceptStudioPrintEditorReturn(request.nextUrl.searchParams);
    return new Response(null, { status: 303, headers: { ...headers, Location: path ?? "/admin/modules/media?error=whcc-editor" } });
  } catch {
    return new Response("Could not return from WHCC. Refresh this page to try again.", { status: 503, headers });
  }
}

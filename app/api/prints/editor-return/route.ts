import type { NextRequest } from "next/server";
import { acceptPrintEditorReturn } from "@/lib/prints/editor";

export async function GET(request: NextRequest) {
  const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  let url: URL | null;
  try {
    url = await acceptPrintEditorReturn(request.nextUrl.searchParams);
  } catch {
    return new Response("We couldn’t load your finished print. Refresh this page to try again.", { status: 503, headers });
  }
  return url
    ? new Response(null, { status: 303, headers: { ...headers, Location: url.href } })
    : new Response("This editor link has expired. Return to the print shop to start again.", { status: 410, headers });
}

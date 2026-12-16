
import "server-only";
import { z } from "zod";

type EditorRequest = (path: string, body?: unknown) => Promise<unknown>;
type Redirect = { text: string; url: string };

const editResponse = z.object({ actions: z.object({ edit: z.object({ url: z.url() }) }) });

export async function requestWhccEditorLink(
  request: EditorRequest,
  configuredProductId: string,
  environment: string,
  redirects: { complete: Redirect; cancel: Redirect },
  settings: Record<string, boolean>,
) {
  const response = await request("commerce/configured-products/" + encodeURIComponent(configuredProductId) + "/edit-link", {
    redirects, settings,
  });
  const url = new URL(editResponse.parse(response).actions.edit.url);
  const host = environment === "live" ? "https://editor.dragdrop.design" : "https://editor-stage.dragdrop.design";
  if (url.origin !== host || url.username || url.password) throw new Error("Unrecognized print editor.");
  return url.href;
}

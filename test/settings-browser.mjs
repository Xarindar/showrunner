import assert from "node:assert/strict";
import { build } from "esbuild";
import { resolve } from "node:path";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");

// Exercise the settings controls without contacting a payment provider, print lab or database.
const bundle = await build({
  stdin: { resolveDir: process.cwd(), loader: "tsx", contents: `
    import { createRoot } from "react-dom/client";
    import { SettingsList } from "./modules/settings/settings-list";
    import { PrintPricingForm } from "./modules/prints/pricing-form";
    import { NotificationProvider } from "./components/ui/notifications";
    import "./app/globals.css";
    import "./app/admin/design-tokens.css";
    import "./app/admin/design-system.css";
    const params = new URLSearchParams(location.search);
    createRoot(document.getElementById("root")).render(
      <div className="showrunner-admin"><main className="admin-main"><NotificationProvider>
        {params.get("section") === "pricing"
          ? <PrintPricingForm markup={3500} normalizePrices revision={1} />
          : <SettingsList businessName="Studio" contactEmail="owner@example.com" showExtras={!params.has("minimal")} hasAccessSettings />}
      </NotificationProvider></main></div>
    );
  ` },
  bundle: true, write: false, jsx: "automatic", outfile: resolve("settings-fixture.js"),
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  plugins: [{ name: "settings-fixture", setup(builder) {
    builder.onResolve({ filter: /^next\/link$|^\.\/pricing-actions$/ }, args => ({ path: args.path, namespace: "fixture" }));
    builder.onLoad({ filter: /.*/, namespace: "fixture" }, args => ({
      loader: "tsx", resolveDir: process.cwd(),
      contents: args.path === "next/link"
        ? "export default function Link(props) { return <a {...props} /> }"
        : "export const savePrintPricing = async () => ({message:'Print pricing saved.'}), retryPrintHandoff = async () => ({});"
    }));
  } }]
});
const file = extension => bundle.outputFiles.find(output => output.path.endsWith(extension)).text;
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
try {
  for (const width of [1360, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: width < 500 });
    await page.route("**/*", route => route.fulfill({ contentType: "text/html", body:
      `<!doctype html><meta name="viewport" content="width=device-width"><style>${file(".css")}</style><div id="root"></div><script>${file(".js")}</script>` }));
    const url = "https://studio.example/admin/modules/settings";
    await page.goto(url);
    const search = page.getByRole("searchbox");
    await search.waitFor();
    const links = page.getByRole("navigation").getByRole("link");
    assert.deepEqual((await links.locator("strong").allTextContents()).slice(0, 4),
      ["Payments", "Print orders", "Print pricing", "Session extras"]);
    assert(await search.evaluate(input => parseFloat(getComputedStyle(input).paddingLeft) >= 36));
    assert(await links.first().evaluate(link => link.getBoundingClientRect().height >= 44));
    assert(await page.locator("main").evaluate(main => main.scrollWidth <= main.clientWidth));
    await search.fill("WHCC");
    assert.equal(await links.count(), 2);
    for (const term of ["extra photo", "outfit", "location", "download price"]) {
      await search.fill(term);
      assert.equal(await links.count(), 1);
      assert.match(await links.innerText(), /Session extras/);
    }
    await search.fill("no such setting");
    await page.getByText(/No settings found/).waitFor();
    await search.fill("print pricing");
    await search.press("Tab");
    await page.keyboard.press("Enter");
    const example = page.locator("output");
    assert.match(await example.innerText(), /\$14\.99/);
    await page.locator('[name="markup"]').fill("50");
    assert.match(await example.innerText(), /\$15\.99/);
    await page.getByRole("switch").uncheck();
    assert.match(await example.innerText(), /\$15\.00/);
    await page.getByRole("button", { name: "Save pricing" }).click();
    await page.getByText("Print pricing saved.").waitFor();
    await page.goto(url + "?minimal");
    await search.waitFor();
    assert.equal(await links.filter({ hasText: "Session extras" }).count(), 0);
    await page.close();
  }
  console.log("Settings search, keyboard navigation, sales links, pricing example and mobile layout passed.");
} finally {
  await browser.close();
}

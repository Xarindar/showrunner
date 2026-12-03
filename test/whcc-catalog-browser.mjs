import assert from "node:assert/strict";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });

// Run against the connected local sample shop. Only browse, configure and review.
try {
  const page = await browser.newPage();
  await page.goto("http://localhost:5173/jazz/prints");
  await page.getByRole("button", { name: /Choose Local sample artwork/i }).first().click();
  await page.locator(".print-wizard__types button").filter({ hasText: /Photo Print/i }).first().click();
  const paper = page.getByRole("combobox", { name: "paper", exact: true });
  await paper.selectOption("deep_matte");
  await page.getByRole("combobox", { name: "size", exact: true }).selectOption("11x14");
  await page.getByRole("button", { name: "Review this print" }).click();
  const summary = await page.locator(".print-wizard__order-summary").innerText();
  assert.match(summary, /Deep Matte/i);
  assert.match(summary, /11×14/);
  await page.getByRole("button", { name: "Change size or finish" }).click();
  assert.equal(await paper.inputValue(), "deep_matte");
  await page.getByRole("button", { name: "Back to print types" }).click();
  await page.locator(".print-wizard__types button").filter({ hasText: /Framed Print/i }).click();
  const frames = page.locator(".print-frames__grid button");
  await frames.first().waitFor();
  assert.ok(await frames.count() > 1);
  const search = page.getByRole("searchbox", { name: "Search frames" });
  await search.fill("Academie");
  await page.getByRole("button", { name: "Academie Gold", exact: true }).click();
  assert.ok(await page.getByLabel("size", { exact: true }).locator("option").count() > 1);
  const proof = page.locator('img[alt$="preview from WHCC"]');
  await proof.waitFor({ timeout: 120000 });
  const first = await proof.getAttribute("src");
  await page.getByRole("button", { name: "Change frame" }).click();
  await page.getByRole("button", { name: "Academie Black", exact: true }).click();
  await page.waitForFunction(previous => {
    const image = document.querySelector('img[alt$="preview from WHCC"]');
    return image?.complete && image.naturalWidth > 0 && image.src !== previous;
  }, first, { timeout: 120000 });
  const selected = await proof.getAttribute("src");
  await page.getByRole("button", { name: "Review this print" }).click();
  assert.equal(await proof.getAttribute("src"), selected);
} finally {
  await browser.close();
}

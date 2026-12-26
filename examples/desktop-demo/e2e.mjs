import assert from "node:assert/strict";
import { chromium } from "playwright";
import { createServer } from "vite";
import path from "node:path";

const demoRoot = path.resolve(import.meta.dirname);

async function main() {
  const server = await createServer({
    root: demoRoot,
    configFile: path.join(demoRoot, "vite.config.ts"),
    server: { host: "127.0.0.1", port: 4173, strictPort: false },
    logLevel: "error",
  });
  await server.listen();
  const address = server.httpServer?.address();
  const port = typeof address === "object" && address ? address.port : 4173;
  const url = `http://127.0.0.1:${port}/`;

  const consoleErrors = [];
  const pageErrors = [];

  let browser;
  try {
    try {
      browser = await chromium.launch({ headless: true });
    } catch {
      browser = await chromium.launch({ headless: true, channel: "chrome" });
    }

    const page = await browser.newPage();
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.goto(url, { waitUntil: "networkidle" });

    // 1. Verify SVG namespace in real browser DOM
    const svgNs = await page.evaluate(() => {
      const svg = document.querySelector("svg");
      const pathEl = document.querySelector("svg path");
      return { svg: svg?.namespaceURI, path: pathEl?.namespaceURI };
    });
    assert.equal(svgNs.svg, "http://www.w3.org/2000/svg");
    assert.equal(svgNs.path, "http://www.w3.org/2000/svg");

    // 2. Verify initial notes list rendered
    await page.waitForSelector('[data-note-id="n-1"]');
    assert.equal(await page.locator(".note-item").count(), 3);

    // 3. Verify search race cancellation (rapid typing triggers abort of stale IPC)
    const search = page.getByTestId("search-input");
    await search.fill("Wails");
    await page.waitForTimeout(80); // let first debounced IPC start (90ms latency)
    await search.fill("Release");
    await page.waitForTimeout(260); // wait for second debounced IPC to resolve

    assert.equal(await page.locator(".note-item").count(), 1);
    const matchedTitle = await page.locator(".note-item .note-title").first().textContent();
    assert.equal(matchedTitle?.trim(), "Release v0.1.0 Notes");
    const abortedText = await page.getByTestId("footer-aborted-count").textContent();
    assert.match(abortedText ?? "", /Aborted IPC: [1-9]\d*/);

    // 4. Verify IPC error state and recovery
    await search.fill("error");
    await page.waitForSelector('[data-testid="ipc-error"]');
    await search.fill("");
    await page.waitForTimeout(220);
    assert.equal(await page.locator(".note-item").count(), 3);

    // 5. Verify Modal Escape close + ctx.defer window listener cleanup
    assert.equal(
      (await page.getByTestId("footer-esc-count").textContent())?.trim(),
      "Active Esc listeners: 0",
    );
    await page.getByTestId("new-note-btn").click();
    await page.waitForSelector('[data-testid="new-note-modal"]');
    assert.equal(
      (await page.getByTestId("footer-esc-count").textContent())?.trim(),
      "Active Esc listeners: 1",
    );
    await page.keyboard.press("Escape");
    await page.waitForSelector('[data-testid="new-note-modal"]', { state: "detached" });
    assert.equal(
      (await page.getByTestId("footer-esc-count").textContent())?.trim(),
      "Active Esc listeners: 0",
    );

    // 6. Verify CRUD: create note via modal, edit in detail pane, delete note
    await page.getByTestId("new-note-btn").click();
    await page.getByTestId("modal-title-input").fill("Playwright Note");
    await page.getByTestId("modal-body-input").fill("Created during E2E test");
    await page.getByTestId("modal-save-btn").click();
    await page.waitForSelector('[data-testid="new-note-modal"]', { state: "detached" });
    await page.waitForTimeout(200);

    assert.equal(await page.locator(".note-item").count(), 4);
    const titleInput = page.getByTestId("detail-title-input");
    assert.equal(await titleInput.inputValue(), "Playwright Note");
    await titleInput.fill("Playwright Note Edited");
    assert.equal(
      (await page.locator(".note-item .note-title").first().textContent())?.trim(),
      "Playwright Note Edited",
    );

    // Delete n-2
    await page.getByTestId("delete-n-2").click();
    await page.waitForTimeout(180);
    assert.equal(await page.locator(".note-item").count(), 3);

    // 7. Verify sidebar Hash Router switching
    await page.getByTestId("nav-settings").click();
    await page.waitForSelector('[data-testid="settings-page"]');
    assert.equal(page.url().endsWith("#/settings"), true);

    await page.getByTestId("nav-notes").click();
    await page.waitForSelector('[data-testid="notes-list"]');
    assert.equal(page.url().endsWith("#/notes"), true);

    // 8. Zero console or page errors
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    console.log("E2E PASSED: SVG, IPC race abort, error retry, Esc modal defer cleanup, CRUD, Router, 0 console errors.");
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});

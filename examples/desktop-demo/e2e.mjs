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

    // 8. Real Chromium DOM verification for runtime hardening (B05, B08, B09, B10, B11)
    const repoRoot = path.resolve(demoRoot, "../..");
    const hardening = await page.evaluate(
      async ({ urPath, jsxPath, portalPath }) => {
        const ur = await import(urPath);
        const { jsx, jsxs, Fragment } = await import(jsxPath);
        const { Portal } = await import(portalPath);

      const host = document.createElement("div");
      document.body.appendChild(host);

      // B05: Fragment sibling ref mutating signal during mount
      const hidden = ur.signal(false);
      const u1 = ur.mount(
        host,
        jsxs(Fragment, {
          children: [
            () => (hidden.get() ? null : "old"),
            jsx("i", { ref: () => hidden.set(true) }),
          ],
        }),
      );
      const b05Initial = host.textContent;
      hidden.set(false);
      const b05Restored = host.textContent;
      u1();

      // B10: Controlled <select value={sig}> with dynamic <For> options
      const selected = ur.signal("a");
      const options = ur.signal([]);
      const u2 = ur.mount(
        host,
        jsx("select", {
          value: selected,
          children: jsx(ur.For, {
            each: options,
            key: (x) => x,
            children: (x) => jsx("option", { value: x, children: x }),
          }),
        }),
      );
      const selectEl = host.querySelector("select");
      options.set(["a", "b", "c"]);
      const b10Value = selectEl.value;
      u2();

      // B11: <For> inside <svg><foreignObject> creates XHTML nodes on update
      const rows = ur.signal([1]);
      const u3 = ur.mount(
        host,
        jsx("svg", {
          children: jsx("foreignObject", {
            children: jsx(ur.For, {
              each: rows,
              key: (x) => x,
              children: (item) => jsx("div", { class: "fo-e2e", children: item }),
            }),
          }),
        }),
      );
      rows.set([1, 2]);
      const foDivs = Array.from(host.querySelectorAll(".fo-e2e"));
      const b11Namespaces = foDivs.map((el) => el.namespaceURI);
      u3();

      // B08: Portal mount failure rolls back scroll lock, escape handler, and host
      let escaped = 0;
      const u4 = ur.mount(
        host,
        jsx(ur.ErrorBoundary, {
          fallback: () => "portal-caught",
          children: jsx(Portal, {
            open: true,
            lockScroll: true,
            onEscape: () => {
              escaped += 1;
            },
            children: () => {
              throw new Error("portal-e2e-boom");
            },
          }),
        }),
      );
      const b08Text = host.textContent;
      const b08Overflow = document.body.style.overflow;
      const b08PortalHosts = document.querySelectorAll("[data-underreact-portal]").length;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      const b08Escaped = escaped;
      u4();

      // B09: Nested ErrorBoundary forwards update-time fallback error to outer boundary
      const broken = ur.signal(false);
      const u5 = ur.mount(
        host,
        jsx(ur.ErrorBoundary, {
          fallback: (err) => `outer:${err.message}`,
          children: jsx(ur.ErrorBoundary, {
            fallback: () => {
              throw new Error("inner-fb");
            },
            children: () => {
              if (broken.get()) throw new Error("inner");
              return "ok";
            },
          }),
        }),
      );
      broken.set(true);
      const b09Text = host.textContent;
      u5();

      host.remove();
      return {
        b05Initial,
        b05Restored,
        b10Value,
        b11Namespaces,
        b08Text,
        b08Overflow,
        b08PortalHosts,
        b08Escaped,
        b09Text,
      };
    }, {
      urPath: `/@fs${path.join(repoRoot, "src/index.ts")}`,
      jsxPath: `/@fs${path.join(repoRoot, "src/jsx-runtime.ts")}`,
      portalPath: `/@fs${path.join(repoRoot, "x/ui/portal.ts")}`,
    });

    assert.equal(hardening.b05Initial, "");
    assert.equal(hardening.b05Restored, "old");
    assert.equal(hardening.b10Value, "a");
    assert.deepEqual(hardening.b11Namespaces, [
      "http://www.w3.org/1999/xhtml",
      "http://www.w3.org/1999/xhtml",
    ]);
    assert.equal(hardening.b08Text, "portal-caught");
    assert.equal(hardening.b08Overflow, "");
    assert.equal(hardening.b08PortalHosts, 0);
    assert.equal(hardening.b08Escaped, 0);
    assert.equal(hardening.b09Text, "outer:inner-fb");

    // 9. Real Chromium browser semantics: controlled input caret, Select viewport flip, Dialog+Select Escape LIFO & focus restore
    await page.evaluate(
      async ({ urPath, jsxPath, dialogPath, selectPath }) => {
        const ur = await import(urPath);
        const { jsx, jsxs } = await import(jsxPath);
        const { Dialog } = await import(dialogPath);
        const { Select } = await import(selectPath);

        const host = document.createElement("div");
        host.id = "browser-semantics-host";
        document.body.appendChild(host);

        const text = ur.signal("hello");
        const bottomSelected = ur.signal("opt-1");
        const dialogOpen = ur.signal(false);
        const innerSelected = ur.signal("a");
        const manyOptions = Array.from({ length: 8 }, (_, i) => ({
          value: `opt-${i + 1}`,
          label: `Option ${i + 1}`,
        }));

        const unmount = ur.mount(
          host,
          jsxs("div", {
            children: [
              jsx("input", {
                id: "caret-input",
                value: text,
                onInput: (e) => text.set(e.currentTarget.value),
              }),
              jsx("div", {
                style: { position: "fixed", bottom: "8px", left: "20px", zIndex: "10" },
                children: jsx(Select, {
                  value: bottomSelected,
                  onValueChange: (v) => bottomSelected.set(v),
                  options: manyOptions,
                  "aria-label": "Bottom Select",
                }),
              }),
              jsx("button", {
                id: "open-nested-dialog",
                onClick: () => dialogOpen.set(true),
                children: "Open Dialog",
              }),
              jsx(Dialog, {
                open: dialogOpen,
                onClose: () => dialogOpen.set(false),
                "aria-label": "Nested Dialog",
                contentStyle: {
                  position: "fixed",
                  top: "40px",
                  left: "40px",
                  zIndex: "100",
                  background: "#fff",
                  padding: "12px",
                },
                children: () =>
                  jsxs("div", {
                    id: "nested-dialog-body",
                    children: [
                      jsx("p", { children: "Dialog Content" }),
                      jsx(Select, {
                        value: innerSelected,
                        onValueChange: (v) => innerSelected.set(v),
                        options: [
                          { value: "a", label: "Alpha" },
                          { value: "b", label: "Beta" },
                        ],
                        "aria-label": "Inner Select",
                      }),
                    ],
                  }),
              }),
            ],
          }),
        );
        window.__cleanupBrowserSemantics = () => {
          unmount();
          host.remove();
        };
      },
      {
        urPath: `/@fs${path.join(repoRoot, "src/index.ts")}`,
        jsxPath: `/@fs${path.join(repoRoot, "src/jsx-runtime.ts")}`,
        dialogPath: `/@fs${path.join(repoRoot, "x/ui/dialog.ts")}`,
        selectPath: `/@fs${path.join(repoRoot, "x/ui/select.ts")}`,
      },
    );

    // 9a. Controlled input preserves caret position when typing in the middle
    await page.evaluate(() => {
      const input = document.getElementById("caret-input");
      input.focus();
      input.setSelectionRange(2, 2);
    });
    await page.keyboard.type("X");
    const caretState = await page.evaluate(() => {
      const input = document.getElementById("caret-input");
      return {
        value: input.value,
        start: input.selectionStart,
        end: input.selectionEnd,
      };
    });
    assert.deepEqual(caretState, { value: "heXllo", start: 3, end: 3 });

    // 9b. Select near viewport bottom flips upward based on real getBoundingClientRect
    const bottomTrigger = page.locator('button[aria-label="Bottom Select"]');
    await bottomTrigger.click();
    await page.waitForSelector('[role="listbox"]');
    const flipGeom = await page.evaluate(() => {
      const trigger = document.querySelector('button[aria-label="Bottom Select"]');
      const menu = document.querySelector('[role="listbox"]');
      const t = trigger.getBoundingClientRect();
      const m = menu.getBoundingClientRect();
      return {
        menuTop: m.top,
        menuBottom: m.bottom,
        triggerTop: t.top,
      };
    });
    assert.equal(
      flipGeom.menuBottom <= flipGeom.triggerTop + 2 && flipGeom.menuTop < flipGeom.triggerTop,
      true,
      `Expected bottom Select menu to flip above trigger, got ${JSON.stringify(flipGeom)}`,
    );
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="listbox"]', { state: "detached" });

    // 9c. Dialog + inner Select: real Escape closes LIFO and restores focus to dialog trigger
    const openDialogBtn = page.locator("#open-nested-dialog");
    await openDialogBtn.focus();
    await openDialogBtn.click();
    await page.waitForSelector("#nested-dialog-body");

    await page.locator('button[aria-label="Inner Select"]').click();
    await page.waitForSelector('[role="listbox"]');

    // First Escape closes only the inner Select; Dialog remains open
    await page.keyboard.press("Escape");
    await page.waitForSelector('[role="listbox"]', { state: "detached" });
    assert.equal(await page.locator("#nested-dialog-body").isVisible(), true);

    // Second Escape closes the Dialog and restores focus to #open-nested-dialog
    await page.keyboard.press("Escape");
    await page.waitForSelector("#nested-dialog-body", { state: "detached" });
    const activeId = await page.evaluate(() => document.activeElement?.id ?? "");
    assert.equal(activeId, "open-nested-dialog");

    await page.evaluate(() => window.__cleanupBrowserSemantics?.());

    // 10. Zero console or page errors
    assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join("; ")}`);
    assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join("; ")}`);

    console.log("E2E PASSED: SVG, IPC race abort, error retry, Esc modal defer cleanup, CRUD, Router, Chromium hardening (B05/B08/B09/B10/B11), caret/Select flip/Dialog LIFO focus, 0 console errors.");
  } finally {
    if (browser) await browser.close();
    await server.close();
  }
}

main().catch((err) => {
  console.error("E2E FAILED:", err);
  process.exit(1);
});

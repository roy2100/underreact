import assert from "node:assert/strict";
import { mkdir, open, writeFile } from "node:fs/promises";
import { cpus } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { build, preview } from "vite";

const root = import.meta.dirname;
const outDir = "dist/benchmark";
const sizes = process.argv.slice(2).map(Number);
if (!sizes.length) sizes.push(100, 1000, 5000);
const runs = Number(process.env.RUNS ?? 7);
assert([...sizes, runs].every(n => Number.isSafeInteger(n) && n > 0));
const config = { root, mode: "benchmark", build: { outDir }, logLevel: "warn" };
await build(config);
const server = await preview({ ...config, preview: { host: "127.0.0.1", port: 0 } });
const dir = join(root, "dist", "results");
const trace = process.env.TRACE === "1";
let browser;
try {
  browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
  const report = {
    date: new Date(), chrome: browser.version(), cpu: cpus()[0].model,
    viewport: { width: 1280, height: 800 }, runs, trace, results: [],
  };
  await mkdir(dir, { recursive: true });
  for (const size of sizes) {
    const result = await measure(report, size);
    report.results.push(result);
    console.log(size, "rows (median ms)");
    console.table(result.medians);
    console.table(result.memory);
    await writeFile(join(dir, trace ? "traced.json" : "performance.json"), JSON.stringify(report, null, 2));
  }
  console.log("Results:", dir);
} finally {
  await browser?.close();
  await server.close();
}

async function measure({ viewport }, size) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const samples = [];
  const memory = [];
  const totals = Array.from({ length: size }, (_, i) => 1 + i % 9);
  let sum = totals.reduce((s, qty, i) => s + qty * (10 + i * 17 % 90), 0);
  const increment = totals.reduce((a, b) => a + b);
  const url = server.resolvedUrls.local[0] + "?" + size;

  async function metrics() {
    const { metrics } = await cdp.send("Performance.getMetrics");
    return Object.fromEntries(metrics.map(m => [m.name, m.value * 1000]));
  }

  async function snapshot(stage) {
    await cdp.send("HeapProfiler.collectGarbage");
    await page.waitForTimeout(100);
    await cdp.send("HeapProfiler.collectGarbage");
    const counters = await cdp.send("Memory.getDOMCounters");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    memory.push({ stage, ...counters, heapMiB: +(usedSize / 2 ** 20).toFixed(2) });
  }

  async function sample(action, round) {
    const before = action === "mount" ? null : await metrics();
    if (!before) await page.goto(url, { timeout: 90000 });
    const sync = await page.evaluate(async action => {
      const first = s => document.querySelector(s);
      const actions = {
        edit() {
          const input = first("input[type=number]");
          input.value = String(Number(input.value) + 1);
          input.dispatchEvent(new Event("input", { bubbles: true }));
        },
        batch: window.bumpPrices,
        board: () => first("nav button:last-child").click(),
        move: () => first("article button").click(),
        undo: () => first("header div button").click(),
        redo: () => first("header div button:last-child").click(),
        table: () => first("nav button").click(),
      };
      const start = performance.now();
      if (action !== "mount") actions[action]();
      const elapsed = performance.now() - start;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return action === "mount" ? performance.getEntriesByName("mount")[0].duration : elapsed;
    }, action);
    const after = await metrics();
    const delta = key => after[key] - (before?.[key] ?? 0);
    if (round >= 0) samples.push({
      action, round, sync, layout: delta("LayoutDuration"), style: delta("RecalcStyleDuration"),
    });
    if (action === "edit") sum++;
    if (action === "batch") sum += increment;
    const state = await page.evaluate(action => {
      const table = document.querySelector("tbody");
      const first = document.querySelector("article strong");
      return {
        sum: Number(document.querySelector("footer strong").textContent.slice(3)),
        rows: table ? table.rows.length : document.querySelectorAll("article").length,
        focused: action !== "edit" || document.activeElement === document.querySelector("input[type=number]"),
        moved: table ? table.querySelector("select").value === "Doing" : first?.textContent !== "Task 1",
      };
    }, action);
    assert.deepEqual(errors, []);
    assert.deepEqual(state, { sum, rows: size, focused: true, moved: ["move", "redo", "table"].includes(action) },
      JSON.stringify({ action, state, sum }));
  }

  if (trace) {
    await cdp.send("Tracing.start", {
      categories: "devtools.timeline,blink.user_timing,v8,disabled-by-default-devtools.timeline",
      transferMode: "ReturnAsStream",
    });
  }
  for (let i = -1; i < runs; i++) await sample("mount", i);
  await snapshot("mounted");
  for (let i = -1; i < runs; i++) {
    await page.locator("input[type=number]").first().focus();
    await sample("edit", i);
    await page.evaluate(() => document.activeElement.blur());
    await sample("batch", i);
    for (const action of ["board", "move", "undo", "redo", "table"]) await sample(action, i);
    // Restore the same card for the next round.
    await page.locator("header div button").first().click();
    if (i === -1 || i === runs - 1) await snapshot(i === -1 ? "warm" : "final");
  }
  if (trace) {
    const done = new Promise(resolve => cdp.once("Tracing.tracingComplete", resolve));
    await cdp.send("Tracing.end");
    const { stream, dataLossOccurred } = await done;
    const file = await open(join(dir, `trace-${size}.json`), "w");
    try {
      while (true) {
        const chunk = await cdp.send("IO.read", { handle: stream });
        await file.writeFile(chunk.data, chunk.base64Encoded ? "base64" : "utf8");
        if (chunk.eof) break;
      }
    } finally {
      await file.close();
      await cdp.send("IO.close", { handle: stream });
    }
    assert(!dataLossOccurred, "Trace buffer overflow. Reduce RUNS or row count.");
  }
  await page.close();
  const medians = {};
  for (const [action, group] of Object.entries(Object.groupBy(samples, s => s.action))) {
    medians[action] = {};
    for (const key of ["sync", "style", "layout"]) {
      const values = group.map(s => s[key]).sort((a, b) => a - b);
      medians[action][key] = +((values[Math.floor((runs - 1) / 2)] + values[Math.floor(runs / 2)]) / 2).toFixed(3);
    }
  }
  return { size, medians, samples, memory };
}

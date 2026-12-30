import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const BENCH_SCRIPT = join("examples", "mini-airtable", "bench.mjs");
const RESULT_JSON = join("examples", "mini-airtable", "dist", "results", "performance.json");

// Deterministic structural budgets for the default 1000-row guard run.
const GUARD_DEFAULTS = {
  size: 1000,
  runs: 2,
  maxNodes: 55_100, // baseline: 55,071
  maxListeners: 11_050, // baseline: 11,017
  maxMountedHeapMiB: 9.0, // baseline: ~6.8 MiB (room for Linux/V8 variance)
  maxHeapGrowthMiB: 1.0, // final - warm should stay near 0
};

function run(cmd, args, { cwd = ROOT, env = process.env } = {}) {
  const res = spawnSync(cmd, args, { cwd, env, stdio: "inherit" });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`Command failed (${res.status}): ${cmd} ${args.join(" ")}`);
  }
}

function gitStdout(args) {
  const res = spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
  }
  return res.stdout.trim();
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function appendSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    appendFileSync(summaryPath, markdown + "\n");
  }
}

function runGuard() {
  const size = Number(process.env.PERF_GUARD_SIZE ?? GUARD_DEFAULTS.size);
  const runs = Number(process.env.PERF_GUARD_RUNS ?? GUARD_DEFAULTS.runs);
  assert(Number.isSafeInteger(size) && size > 0, "Invalid PERF_GUARD_SIZE");
  assert(Number.isSafeInteger(runs) && runs > 0, "Invalid PERF_GUARD_RUNS");

  run(process.execPath, [BENCH_SCRIPT, String(size)], {
    env: { ...process.env, RUNS: String(runs) },
  });

  const report = JSON.parse(readFileSync(join(ROOT, RESULT_JSON), "utf8"));
  const entry = report.results.find((r) => r.size === size);
  assert(entry, `Missing ${size}-row result in ${RESULT_JSON}`);

  const byStage = Object.fromEntries(entry.memory.map((m) => [m.stage, m]));
  const { mounted, warm, final } = byStage;
  assert(mounted && warm && final, "Missing memory snapshots (mounted/warm/final)");

  const failures = [];
  if (mounted.nodes !== warm.nodes || warm.nodes !== final.nodes) {
    failures.push(
      `DOM node leak detected: mounted=${mounted.nodes}, warm=${warm.nodes}, final=${final.nodes}`,
    );
  }
  if (warm.jsEventListeners !== final.jsEventListeners) {
    failures.push(
      `Event listener leak detected: warm=${warm.jsEventListeners}, final=${final.jsEventListeners}`,
    );
  }

  const heapGrowth = +(final.heapMiB - warm.heapMiB).toFixed(2);
  if (heapGrowth > GUARD_DEFAULTS.maxHeapGrowthMiB) {
    failures.push(
      `Heap grew ${heapGrowth} MiB between warm (${warm.heapMiB}) and final (${final.heapMiB}) (max ${GUARD_DEFAULTS.maxHeapGrowthMiB} MiB)`,
    );
  }

  if (size === GUARD_DEFAULTS.size) {
    if (final.nodes > GUARD_DEFAULTS.maxNodes) {
      failures.push(`DOM nodes ${final.nodes} exceeded budget ${GUARD_DEFAULTS.maxNodes}`);
    }
    if (final.jsEventListeners > GUARD_DEFAULTS.maxListeners) {
      failures.push(
        `Event listeners ${final.jsEventListeners} exceeded budget ${GUARD_DEFAULTS.maxListeners}`,
      );
    }
    if (mounted.heapMiB > GUARD_DEFAULTS.maxMountedHeapMiB) {
      failures.push(
        `Mounted heap ${mounted.heapMiB} MiB exceeded budget ${GUARD_DEFAULTS.maxMountedHeapMiB} MiB`,
      );
    }
  }

  const summary = [
    `### Mini Airtable Perf Guard (${size} rows, RUNS=${runs})`,
    "",
    "| Metric | mounted | warm | final | Status |",
    "| :--- | ---: | ---: | ---: | :---: |",
    `| DOM nodes | ${mounted.nodes} | ${warm.nodes} | ${final.nodes} | ${mounted.nodes === final.nodes ? "PASS" : "FAIL"} |`,
    `| JS event listeners | ${mounted.jsEventListeners} | ${warm.jsEventListeners} | ${final.jsEventListeners} | ${warm.jsEventListeners === final.jsEventListeners ? "PASS" : "FAIL"} |`,
    `| JS heap (MiB) | ${mounted.heapMiB} | ${warm.heapMiB} | ${final.heapMiB} (Δ ${heapGrowth >= 0 ? "+" : ""}${heapGrowth}) | ${heapGrowth <= GUARD_DEFAULTS.maxHeapGrowthMiB ? "PASS" : "FAIL"} |`,
    "",
  ].join("\n");

  console.log("\n" + summary);
  appendSummary(summary);

  if (failures.length > 0) {
    console.error("Perf guard failed:\n- " + failures.join("\n- "));
    process.exit(1);
  }
}

function runCompare(args) {
  const failOnRegression = args.includes("--fail-on-regression");
  const positional = args.filter((a) => !a.startsWith("--"));
  const baseRef = positional[0];
  const headRef = positional[1] ?? null;
  if (!baseRef) {
    throw new Error(
      "Usage: node scripts/bench-ci.mjs compare <base-ref> [head-ref] [--fail-on-regression]",
    );
  }

  const sizes = (process.env.SIZES ?? "1000 5000")
    .trim()
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(Number);
  const runs = Number(process.env.RUNS ?? 3);
  const syncThreshold = Number(process.env.PERF_SYNC_THRESHOLD ?? 0.15);
  const heapThreshold = Number(process.env.PERF_HEAP_THRESHOLD ?? 0.05);
  const minSyncMs = Number(process.env.PERF_MIN_SYNC_MS ?? 2.0);

  const baseSha = gitStdout(["rev-parse", "--short", baseRef]);
  const headSha = headRef ? gitStdout(["rev-parse", "--short", headRef]) : gitStdout(["rev-parse", "--short", "HEAD"]);

  const tmpRoot = mkdtempSync(join(tmpdir(), "underreact-bench-"));
  const baseWt = join(tmpRoot, "base");
  const headWt = headRef ? join(tmpRoot, "head") : null;
  const outDir = join(tmpRoot, "out");
  const createdWorktrees = [];

  try {
    run("git", ["worktree", "add", "--detach", baseWt, baseRef]);
    createdWorktrees.push(baseWt);
    symlinkSync(join(ROOT, "node_modules"), join(baseWt, "node_modules"));

    let headDir = ROOT;
    if (headWt) {
      run("git", ["worktree", "add", "--detach", headWt, headRef]);
      createdWorktrees.push(headWt);
      symlinkSync(join(ROOT, "node_modules"), join(headWt, "node_modules"));
      headDir = headWt;
    }

    const passes = [
      { idx: 1, slot: "A", label: baseSha, dir: baseWt },
      { idx: 2, slot: "B", label: headSha, dir: headDir },
      { idx: 3, slot: "B", label: headSha, dir: headDir },
      { idx: 4, slot: "A", label: baseSha, dir: baseWt },
    ];

    const reports = [];
    for (const p of passes) {
      console.log(`\n=== Pass ${p.idx}/4 (${p.slot}: ${p.label}) ===`);
      run(process.execPath, [BENCH_SCRIPT, ...sizes.map(String)], {
        cwd: p.dir,
        env: { ...process.env, RUNS: String(runs) },
      });
      const src = join(p.dir, RESULT_JSON);
      const dst = join(outDir, `${p.idx}-${p.slot}.json`);
      cpSync(src, dst, { recursive: true });
      reports.push(JSON.parse(readFileSync(dst, "utf8")));
    }

    const regressions = [];
    const lines = [
      `## Mini Airtable ABBA Benchmark`,
      "",
      `A = \`${baseSha}\` (${baseRef}), B = \`${headSha}\` (${headRef ?? "working tree"}) · Order **A B B A** · \`RUNS=${runs}\` (${runs * 2} samples/revision) · ${reports[0].cpu} · Chrome ${reports[0].chrome}`,
      "",
      `> Regression rule: both B passes strictly slower than both A passes **and** median sync regression > +${(syncThreshold * 100).toFixed(0)}% (for actions with baseline >= ${minSyncMs} ms), or both B heap passes > both A passes with > +${(heapThreshold * 100).toFixed(0)}% growth.`,
      "",
    ];

    for (let i = 0; i < sizes.length; i++) {
      const sz = sizes[i];
      const items = reports.map((r) => r.results[i]);
      lines.push(`### ${sz.toLocaleString("en-US")} rows`, "");
      lines.push("| Action | Sync A | Sync B | Δ Sync | Style A → B | Layout A → B | Passes (A / B / B / A) |");
      lines.push("| :--- | ---: | ---: | ---: | :--- | :--- | :--- |");

      for (const act of Object.keys(items[0].medians)) {
        const val = (metric, ids) =>
          median(
            ids.flatMap((j) =>
              items[j].samples.filter((s) => s.action === act).map((s) => s[metric]),
            ),
          );
        const a = val("sync", [0, 3]);
        const b = val("sync", [1, 2]);
        const passSync = [0, 1, 2, 3].map((j) => val("sync", [j]));
        const delta = a === 0 ? 0 : b / a - 1;
        const consistentSlower = Math.min(passSync[1], passSync[2]) > Math.max(passSync[0], passSync[3]);
        const isReg = a >= minSyncMs && consistentSlower && delta > syncThreshold;
        if (isReg) {
          regressions.push(
            `${sz} rows \`${act}\` sync: ${a.toFixed(2)} -> ${b.toFixed(2)} ms (${(delta * 100).toFixed(1)}%, passes: ${passSync.map((x) => x.toFixed(2)).join(" / ")})`,
          );
        }
        const deltaStr = `${delta >= 0 ? "+" : ""}${(delta * 100).toFixed(1)}%${isReg ? " ⚠️" : ""}`;
        const styleStr = `${val("style", [0, 3]).toFixed(2)} → ${val("style", [1, 2]).toFixed(2)}`;
        const layoutStr = `${val("layout", [0, 3]).toFixed(2)} → ${val("layout", [1, 2]).toFixed(2)}`;
        const passStr = passSync.map((x) => x.toFixed(2)).join(" / ");
        lines.push(`| ${act} | ${a.toFixed(2)} | ${b.toFixed(2)} | ${deltaStr} | ${styleStr} | ${layoutStr} | ${passStr} |`);
      }

      lines.push("", "| Pass | DOM nodes (warm → final) | Listeners (warm → final) | Heap MiB (mounted / warm / final) |");
      lines.push("| :--- | ---: | ---: | ---: |");
      const heapsMounted = [];
      const heapsFinal = [];
      for (let j = 0; j < 4; j++) {
        const byStage = Object.fromEntries(items[j].memory.map((m) => [m.stage, m]));
        const { mounted, warm, final } = byStage;
        heapsMounted.push(mounted.heapMiB);
        heapsFinal.push(final.heapMiB);
        const tag = j === 0 || j === 3 ? "A" : "B";
        lines.push(
          `| ${j + 1} (${tag}) | ${warm.nodes} → ${final.nodes} | ${warm.jsEventListeners} → ${final.jsEventListeners} | ${mounted.heapMiB} / ${warm.heapMiB} / ${final.heapMiB} |`,
        );
        if (warm.nodes !== final.nodes || warm.jsEventListeners !== final.jsEventListeners) {
          regressions.push(
            `${sz} rows pass ${j + 1} (${tag}) leak: nodes ${warm.nodes}->${final.nodes}, listeners ${warm.jsEventListeners}->${final.jsEventListeners}`,
          );
        }
      }

      for (const [label, vals] of [
        ["mounted", heapsMounted],
        ["final", heapsFinal],
      ]) {
        const aHeap = median([vals[0], vals[3]]);
        const bHeap = median([vals[1], vals[2]]);
        const delta = bHeap / aHeap - 1;
        if (Math.min(vals[1], vals[2]) > Math.max(vals[0], vals[3]) && delta > heapThreshold) {
          regressions.push(
            `${sz} rows ${label} heap: ${aHeap.toFixed(2)} -> ${bHeap.toFixed(2)} MiB (+${(delta * 100).toFixed(1)}%)`,
          );
        }
      }
      lines.push("");
    }

    if (regressions.length > 0) {
      lines.push("### ⚠️ Regressions Detected", "");
      for (const r of regressions) lines.push(`- ${r}`);
      lines.push("");
    } else {
      lines.push("### ✅ No regressions detected", "");
    }

    const md = lines.join("\n");
    console.log("\n" + md);
    appendSummary(md);

    if (failOnRegression && regressions.length > 0) {
      process.exit(1);
    }
  } finally {
    for (const wt of createdWorktrees) {
      if (existsSync(wt)) {
        spawnSync("git", ["worktree", "remove", "--force", wt], { cwd: ROOT, stdio: "inherit" });
      }
    }
    rmSync(tmpRoot, { recursive: true, force: true });
  }
}

const [command, ...rest] = process.argv.slice(2);
if (command === "guard") {
  runGuard();
} else if (command === "compare") {
  runCompare(rest);
} else {
  console.error("Usage: node scripts/bench-ci.mjs <guard|compare> [args]");
  process.exit(2);
}

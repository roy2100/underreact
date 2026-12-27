import { signal, type Context } from "underreact";
import { Icon } from "underreact/x/icon";
import { CheckIcon, CopyIcon, ExternalLinkIcon } from "./icons";
import { HeroDemo } from "./demos/HeroDemo";
import { UiShowcase } from "./demos/UiShowcase";
import { Quickstart } from "./demos/Quickstart";

const VERSION_BADGE = "v1.2";
const INSTALL_CMD = "pnpm add github:roy2100/underreact#v1.2.0";
const REPO_URL = "https://github.com/roy2100/underreact";

const BENCHMARK_ROWS = [
  {
    metric: "Entry JS (raw / gzip)",
    react: "277.6 KB / 82.2 KB",
    underreact: "150.4 KB / 41.5 KB",
    delta: "-45.8% / -49.5%",
  },
  {
    metric: "Initial HTML+JS+CSS (gzip)",
    react: "90.8 KB",
    underreact: "50.2 KB",
    delta: "-44.8%",
  },
  {
    metric: "Frontend build time",
    react: "3,487 ms",
    underreact: "2,972 ms",
    delta: "-14.8%",
  },
  {
    metric: "Cold-start initial render",
    react: "825.8 ms",
    underreact: "709.3 ms",
    delta: "-14.1%",
  },
  {
    metric: "WebKit physical footprint",
    react: "73.0 MB",
    underreact: "70.0 MB",
    delta: "-4.1%",
  },
  {
    metric: "Runtime dependencies",
    react: "5",
    underreact: "2",
    delta: "-60.0%",
  },
];

const PRINCIPLES = [
  {
    title: "Explicit over implicit",
    body: "No hidden currentComponent or getOwner() call-stack globals and no Proxy reactivity. Pass ctx explicitly; read and write signals explicitly.",
  },
  {
    title: "Orthogonal minimalism",
    body: "One idiomatic primitive per job: signal for state, context for lifetimes and AbortSignal, dom for direct node bindings, router for location.",
  },
  {
    title: "Composition over magic",
    body: "Zero custom compiler plugins, zero AST rewrites, zero throw-Promise suspension. Browser DevTools stepping matches your TypeScript 1:1.",
  },
  {
    title: "Stability over flashiness",
    body: "Predictable lifetimes, idempotent dispose(), and cursor-safe inputs matter more than micro-benchmark tricks.",
  },
  {
    title: "Zero-dependency core, opt-in x/",
    body: "Core src/ stays zero-dependency forever. Official x/ extensions program against structural interfaces and native DOM APIs.",
  },
];

export function App(_props: Record<string, never>, ctx: Context) {
  const copiedCmd = signal(false);
  let copyTimer: ReturnType<typeof setTimeout> | null = null;

  ctx.defer(() => {
    if (copyTimer !== null) clearTimeout(copyTimer);
  });

  const copyInstall = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_CMD);
      copiedCmd.set(true);
      if (copyTimer !== null) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => copiedCmd.set(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div>
      <header class="topbar">
        <div class="wrap topbar-inner">
          <a href="#" class="brand">
            <span>underreact</span>
            <span class="brand-version">{VERSION_BADGE}</span>
          </a>
          <nav class="nav" aria-label="Primary">
            <a href="#ui">x/ui</a>
            <a href="#benchmarks">Benchmarks</a>
            <a href="#install">Install</a>
            <a href="#principles">Principles</a>
            <a href={REPO_URL} target="_blank" rel="noreferrer" class="nav-ext">
              GitHub
              <Icon icon={ExternalLinkIcon} size={13} />
            </a>
          </nav>
        </div>
      </header>

      <main>
        <section class="hero">
          <div class="wrap hero-grid">
            <div>
              <h1>Zero-magic TSX for client-side apps.</h1>
              <p class="hero-lead">
                A Go-style, zero-VDOM TypeScript runtime for Wails and Tauri desktop apps,
                PWAs, and local-first tools. Components run once on mount; reactivity is
                explicit via signals and cleanup is explicit via context.
              </p>

              <div class="hero-actions">
                <a href="#install" class="btn btn-primary">
                  Get started
                </a>
                <div class="install-pill">
                  <code>{INSTALL_CMD}</code>
                  <button
                    type="button"
                    class="btn btn-icon"
                    style={{ width: "26px", height: "26px", border: "none", background: "transparent" }}
                    aria-label="Copy install command"
                    onClick={copyInstall}
                  >
                    <Icon icon={() => (copiedCmd.get() ? CheckIcon : CopyIcon)} size={14} />
                  </button>
                </div>
              </div>

              <div class="facts">
                <div>
                  <div class="fact-val">~5 KB</div>
                  <div class="fact-label">minified + gzipped core</div>
                </div>
                <div>
                  <div class="fact-val">0 deps</div>
                  <div class="fact-label">core &amp; x/ extensions</div>
                </div>
                <div>
                  <div class="fact-val">~2.3k LOC</div>
                  <div class="fact-label">auditable TS runtime</div>
                </div>
              </div>
            </div>

            <HeroDemo />
          </div>
        </section>

        <section id="ui" class="section">
          <div class="wrap">
            <div class="section-head">
              <h2>Headless x/ui and x/icon, running live</h2>
              <p>
                Zero-dependency official extensions modeled after Go's <code>x/</code> packages.
                Style them with your own CSS via <code>data-state</code> and WAI-ARIA attributes,
                or copy any single file straight into your app.
              </p>
            </div>
            <UiShowcase />
          </div>
        </section>

        <section id="benchmarks" class="section">
          <div class="wrap">
            <div class="section-head">
              <h2>Measured on a real desktop app</h2>
              <p>
                Before-and-after numbers from migrating GitNap (Swift MacWebShell + Go core)
                from React 18 to underreact on macOS (3 interleaved cold-start runs, median).
              </p>
            </div>

            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th class="num">React 18</th>
                    <th class="num">underreact</th>
                    <th class="num">Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {BENCHMARK_ROWS.map((row) => (
                    <tr>
                      <td>{row.metric}</td>
                      <td class="num">{row.react}</td>
                      <td class="num">{row.underreact}</td>
                      <td class="num delta-good">{row.delta}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <p class="tradeoff-note">
              Honest trade-off: explicit reactive boundaries add ~15% more component lines
              compared to implicit React re-renders, and idle memory in a WebView is still
              dominated by WebKit itself. The real wins are half the JS payload, faster cold
              starts, and a runtime you can read end-to-end in ten minutes.
            </p>
          </div>
        </section>

        <section id="install" class="section">
          <div class="wrap">
            <div class="section-head">
              <h2>Vendor the source or pin a GitHub tag</h2>
              <p>
                TS-source-only and intentionally not published to npm (<code>"private": true</code>)
                to avoid registry supply-chain risk. Standard TypeScript <code>jsx: "react-jsx"</code> with
                no custom compiler plugin.
              </p>
            </div>
            <Quickstart />
          </div>
        </section>

        <section id="principles" class="section">
          <div class="wrap">
            <div class="section-head">
              <h2>Engineering principles</h2>
              <p>
                The guardrails from <a href={`${REPO_URL}/blob/main/VISION.md`} target="_blank" rel="noreferrer">VISION.md</a> that keep underreact small, readable, and predictable.
              </p>
            </div>

            <div class="principles-grid">
              <ul class="principle-list">
                {PRINCIPLES.map((item) => (
                  <li class="principle-item">
                    <h3>{item.title}</h3>
                    <p>{item.body}</p>
                  </li>
                ))}
              </ul>

              <aside class="nongoals">
                <h3>Explicit non-goals</h3>
                <ul>
                  <li>No npm registry distribution (TS-source-only; vendor or pin a Git tag to avoid supply-chain risk).</li>
                  <li>No SSR, hydration, or React Server Components (client-side apps only).</li>
                  <li>No Virtual DOM or concurrent time-slicing scheduler.</li>
                  <li>No custom compiler plugins, macros, or DSLs.</li>
                  <li>No monolithic styled component kit or CSS-in-JS runtime.</li>
                </ul>
              </aside>
            </div>
          </div>
        </section>
      </main>

      <footer class="footer">
        <div class="wrap footer-inner">
          <span>Built with underreact itself — 0 external runtime dependencies.</span>
          <div class="footer-links">
            <a href={REPO_URL} target="_blank" rel="noreferrer">GitHub</a>
            <a href={`${REPO_URL}/blob/main/VISION.md`} target="_blank" rel="noreferrer">VISION.md</a>
            <a href={`${REPO_URL}/blob/main/AGENTS.md`} target="_blank" rel="noreferrer">AGENTS.md</a>
            <a href={`${REPO_URL}/blob/main/docs/framework-comparison.md`} target="_blank" rel="noreferrer">Comparison</a>
          </div>
        </div>
      </footer>
    </div>
  );
}

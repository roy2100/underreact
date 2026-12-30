import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseSync } from "oxc-parser";
import { describe, expect, it } from "vitest";
import * as core from "../src/index";
import * as jsxDevRuntime from "../src/jsx-dev-runtime";
import * as jsxRuntime from "../src/jsx-runtime";

const ROOT = path.resolve(import.meta.dirname, "..");
const SRC_DIR = path.join(ROOT, "src");

function collectModuleSpecifiers(code: string, filename: string): string[] {
  const { program, errors } = parseSync(filename, code);
  if (errors.length > 0) {
    throw new Error(`Failed to parse ${filename}: ${errors[0].message}`);
  }
  const specifiers: string[] = [];
  const visit = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    const record = node as Record<string, unknown>;
    if (
      (record.type === "ImportDeclaration" ||
        record.type === "ExportNamedDeclaration" ||
        record.type === "ExportAllDeclaration") &&
      record.source &&
      typeof (record.source as Record<string, unknown>).value === "string"
    ) {
      specifiers.push((record.source as Record<string, unknown>).value as string);
    } else if (
      record.type === "ImportExpression" &&
      record.source &&
      typeof (record.source as Record<string, unknown>).value === "string"
    ) {
      specifiers.push((record.source as Record<string, unknown>).value as string);
    }
    for (const value of Object.values(record)) {
      if (value && typeof value === "object") visit(value);
    }
  };
  visit(program);
  return specifiers;
}

describe("core maintenance contract (src/)", () => {
  it("locks public runtime export surface for src/index.ts", () => {
    expect(Object.keys(core).sort()).toEqual([
      "ErrorBoundary",
      "For",
      "Fragment",
      "Router",
      "batch",
      "computed",
      "createElement",
      "createRootContext",
      "createRouter",
      "currentRoute",
      "isSignal",
      "matchRoute",
      "mount",
      "navigate",
      "read",
      "shallowEqual",
      "signal",
      "untrack",
    ]);
  });

  it("locks runtime export surface for jsx-runtime and jsx-dev-runtime", () => {
    expect(Object.keys(jsxRuntime).sort()).toEqual(["Fragment", "createElement", "jsx", "jsxs"]);
    expect(Object.keys(jsxDevRuntime).sort()).toEqual(["Fragment", "jsxDEV"]);
  });

  it("keeps src/index.ts version header in sync with package.json", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      version: string;
    };
    const firstLine = readFileSync(path.join(SRC_DIR, "index.ts"), "utf8").split(/\r?\n/, 1)[0];
    expect(firstLine).toBe(`// underreact v${pkg.version}`);
  });

  it("enforces zero external or cross-boundary imports in src/", () => {
    const files = readdirSync(SRC_DIR)
      .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"))
      .sort();
    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const code = readFileSync(path.join(SRC_DIR, file), "utf8");
      const specifiers = collectModuleSpecifiers(code, file);
      for (const spec of specifiers) {
        // Core must remain self-contained so vendoring src/ works in any browser/WebView host.
        if (!spec.startsWith("./") || spec.includes("/../") || spec.endsWith("/..")) {
          violations.push(`${file} -> ${JSON.stringify(spec)}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});

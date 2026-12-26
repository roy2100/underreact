import fs from "node:fs";
import path from "node:path";

export interface Diagnostic {
  file: string;
  line: number;
  column: number;
  snippet: string;
  message: string;
}

const ARROW_OR_FN_RE = /^\s*(?:async\s+)?(?:\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>|function\b)/;

function posToLineCol(src: string, idx: number): { line: number; column: number } {
  const lines = src.slice(0, idx).split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
}

function skipStringOrComment(src: string, i: number): number {
  const ch = src[i];
  if (ch === "/" && src[i + 1] === "/") {
    const end = src.indexOf("\n", i + 2);
    return end === -1 ? src.length : end + 1;
  }
  if (ch === "/" && src[i + 1] === "*") {
    const end = src.indexOf("*/", i + 2);
    return end === -1 ? src.length : end + 2;
  }
  if (ch === "'" || ch === '"' || ch === "`") {
    for (let j = i + 1; j < src.length; j += src[j] === "\\" ? 2 : 1) {
      if (src[j] === ch) return j + 1;
    }
    return src.length;
  }
  return i;
}

function findCloseBrace(src: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < src.length; ) {
    const next = skipStringOrComment(src, i);
    if (next !== i) { i = next; continue; }
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}" && --depth === 0) return i;
    i += 1;
  }
  return -1;
}

function isJsxExprBrace(src: string, braceIdx: number): boolean {
  let k = braceIdx - 1;
  while (k >= 0 && /\s/.test(src[k])) k -= 1;
  if (k < 0) return false;
  if (src[k] === ">") return src[k - 1] !== "=";
  if (src[k] === "=" && k > 0 && /[A-Za-z0-9_-]/.test(src[k - 1])) {
    for (let j = k - 1; j >= 0; j -= 1) {
      if (src[j] === "<" && /[A-Za-z_]/.test(src[j + 1] ?? "")) return true;
      if (src[j] === ">" || src[j] === ";" || src[j] === "{") return false;
    }
  }
  return false;
}

export function checkSource(src: string, file = "<memory>"): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (let i = 0; i < src.length; ) {
    const next = skipStringOrComment(src, i);
    if (next !== i) { i = next; continue; }
    if (src[i] === "{" && isJsxExprBrace(src, i)) {
      const closeIdx = findCloseBrace(src, i);
      if (closeIdx !== -1) {
        const expr = src.slice(i + 1, closeIdx);
        if (!ARROW_OR_FN_RE.test(expr)) {
          const hit = /\.\s*get\s*\(\s*\)/.exec(expr.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, ""));
          if (hit) {
            const { line, column } = posToLineCol(src, i + 1 + hit.index);
            diagnostics.push({ file, line, column, snippet: `{${expr.trim()}}`, message: "Bare `.get()` in JSX will not update. Use `{sig}` or `{() => ...}`." });
          }
        }
      }
    }
    i += 1;
  }
  return diagnostics;
}

function collectTsx(target: string, out: string[]): void {
  const st = fs.statSync(target);
  if (st.isFile() && target.endsWith(".tsx")) out.push(target);
  else if (st.isDirectory()) for (const e of fs.readdirSync(target)) if (e !== "node_modules" && e !== "dist") collectTsx(path.join(target, e), out);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const files: string[] = [];
  for (const t of process.argv.slice(2).length ? process.argv.slice(2) : ["src", "examples"]) if (fs.existsSync(t)) collectTsx(t, files);
  const all = files.flatMap((f) => checkSource(fs.readFileSync(f, "utf8"), f));
  for (const d of all) console.error(`${d.file}:${d.line}:${d.column} - ${d.message}\n  ${d.snippet}`);
  process.exit(all.length > 0 ? 1 : 0);
}

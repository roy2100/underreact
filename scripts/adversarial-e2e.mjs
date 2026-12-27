import { chromium } from "playwright";
import { build } from "vite";

const [bundle] = await build({
  configFile: false,
  logLevel: "error",
  build: {
    lib: { entry: "tests/adversarial.browser.tsx", name: "scenarios", formats: ["iife"] },
    write: false,
  },
});
const browser = await chromium.launch().catch(() => chromium.launch({ channel: "chrome" }));
try {
  const page = await browser.newPage();
  page.on("pageerror", error => {
    console.error(error);
    process.exitCode = 1;
  });
  // Give every test a fresh document with a real history origin, without a dev server.
  await page.route("http://localhost/**", route =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" }));
  async function reset() {
    await page.goto("http://localhost/");
    await page.addScriptTag({ content: bundle.output[0].code });
  }
  await reset();
  const names = await page.evaluate(() => Object.keys(window.scenarios));
  if (!names.length) throw new Error("No browser scenarios found");
  for (const name of names) {
    await reset();
    try {
      await page.evaluate(key => window.scenarios[key](), name);
      console.log("PASS", name);
    } catch (error) {
      console.error("FAIL", name, error.message.split("\n")[0]);
      process.exitCode = 1;
    }
  }
} finally {
  await browser.close();
}

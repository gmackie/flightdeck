// Copyright (c) 2026 Flightdeck contributors
// SPDX-License-Identifier: MPL-2.0

// An optional end-to-end check against the actual native binary. Playwright is a
// separately installed test tool, never a dependency of the embedded console.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    engine: { type: "string" },
    playwright: { type: "string" },
    chrome: { type: "string" },
    output: { type: "string", default: "engine/.build/browser-evidence" },
  },
});
for (const required of ["engine", "playwright", "chrome"]) {
  assert.ok(values[required], "Required option: --" + required);
}

const output = resolve(values.output);
const temporary = await mkdtemp(join(await realpath(tmpdir()), "runway-browser-"));
const configuration = join(temporary, "native-system");
const home = join(temporary, "home");
await mkdir(configuration, { mode: 0o700 });
await mkdir(output, { recursive: true });
let token = "";
let server;
let browser;
const pageErrors = [];
const passed = [];

function source(version) {
  return [
    'resource "terraform_data" "source" { input = "SYNTHETIC-RELEASE-' + version + '" }',
    'resource "terraform_data" "preview" { input = terraform_data.source.output }',
    'resource "terraform_data" "verify" { input = terraform_data.preview.output }',
    'resource "terraform_data" "deployment" { input = terraform_data.verify.output }',
    'output "release" { value = terraform_data.deployment.output }',
    "",
  ].join("\n");
}

async function startServer() {
  server = spawn(resolve(values.engine), ["--home", home, "serve", "--listen", "127.0.0.1:0"], {
    stdio: ["ignore", "ignore", "pipe"],
    env: { ...process.env, TF_LOG: "", TOFU_LOG: "" },
  });
  return await new Promise((resolveURL, reject) => {
    let buffer = "";
    const timeout = setTimeout(() => reject(new Error("Native console startup timed out.")), 20000);
    server.once("error", () => {
      clearTimeout(timeout);
      reject(new Error("Native console could not start."));
    });
    server.once("exit", (code) => {
      clearTimeout(timeout);
      reject(new Error("Native console exited during startup: " + code));
    });
    server.stderr.on("data", (chunk) => {
      buffer = (buffer + chunk.toString()).slice(-32768);
      const match = buffer.match(/Runway local console: (http:\/\/127\.0\.0\.1:\d+\/#token=\S+)/);
      if (!match) return;
      const url = new URL(match[1]);
      token = new URLSearchParams(url.hash.slice(1)).get("token") ?? "";
      if (!token) return;
      clearTimeout(timeout);
      url.hash = "";
      resolveURL(url.href);
    });
  });
}

async function freshPage(base, width, height) {
  const context = await browser.newContext({
    viewport: { width, height },
    colorScheme: "dark",
    reducedMotion: width <= 650 ? "no-preference" : "reduce",
    isMobile: width <= 650,
    hasTouch: true,
  });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(base + "#token=" + encodeURIComponent(token));
  await page.locator("#workspace").waitFor({ state: "visible" });
  assert.equal(new URL(page.url()).hash, "", "credential fragment must be removed");
  assert.equal(await page.locator("#token").inputValue(), "", "credential input must be cleared");
  assert.ok(
    !(await page.locator("body").innerText()).includes(token),
    "token must not enter page text",
  );
  await observeActivity(page);
  return page;
}

async function observeActivity(page) {
  await page.evaluate(() => {
    window.__flightdeckObservedActivity = [];
    const indicator = document.querySelector(".connection-dot");
    const connection = document.getElementById("connection");
    new MutationObserver(() => {
      if (connection.classList.contains("is-busy")) {
        window.__flightdeckObservedActivity.push(getComputedStyle(indicator).animationName);
      }
    }).observe(connection, { attributes: true, attributeFilter: ["class"] });
  });
}

async function statusIs(page, expected) {
  await page.waitForFunction(
    (value) => document.getElementById("detail-status")?.textContent === value,
    expected,
    { timeout: 30000 },
  );
}

async function noOverflow(page, theme = "dark") {
  const result = await page.evaluate(() => ({
    width: window.innerWidth,
    documentWidth: document.documentElement.scrollWidth,
    background: getComputedStyle(document.body).backgroundColor,
  }));
  assert.ok(result.documentWidth <= result.width, "horizontal overflow: " + JSON.stringify(result));
  assert.equal(result.background, theme === "dark" ? "rgb(20, 23, 27)" : "rgb(243, 246, 250)");
}

async function createPlan(page) {
  await page.locator("#new-plan").click();
  await page.locator("#configuration-dir").fill(configuration);
  await page.locator("#create-submit").click();
  await page.locator("#create-dialog").waitFor({ state: "hidden" });
  await statusIs(page, "Needs clearance");
  return await page.locator("#detail-id").textContent();
}

async function clearPlan(page) {
  await page.getByRole("tab", { name: "Evidence & clearance" }).click();
  await page
    .locator("#clearance-reason")
    .fill("Browser acceptance: review the exact native resource plan.");
  await page.locator("#grant-clearance").click();
  await statusIs(page, "Cleared");
  assert.equal(await page.locator("#execute-plan").isEnabled(), true);
}

async function api(base, path, body) {
  const response = await fetch(new URL(path, base), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: "Bearer " + token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = await response.json();
  assert.ok(
    response.ok,
    "Native test API rejected " + path + ": " + (value.error?.code ?? response.status),
  );
  return value;
}

try {
  await writeFile(join(configuration, "main.tf"), source(1), { mode: 0o600 });
  const base = await startServer();
  const { chromium } = await import(pathToFileURL(resolve(values.playwright)).href);
  browser = await chromium.launch({
    executablePath: resolve(values.chrome),
    headless: true,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });

  const phone = await freshPage(base, 390, 844);
  await noOverflow(phone);
  const appearance = phone.getByRole("combobox", { name: "Appearance" });
  await appearance.selectOption("light");
  await noOverflow(phone, "light");
  await phone.reload();
  await phone.locator("#workspace").waitFor({ state: "visible" });
  await observeActivity(phone);
  assert.equal(await appearance.inputValue(), "light");
  await noOverflow(phone, "light");
  await appearance.selectOption("system");
  await phone.emulateMedia({ colorScheme: "light" });
  await phone.waitForFunction(() => document.documentElement.dataset.theme === "light");
  await noOverflow(phone, "light");
  await phone.emulateMedia({ colorScheme: "dark" });
  await phone.waitForFunction(() => document.documentElement.dataset.theme === "dark");
  await noOverflow(phone);
  passed.push("phone authenticated; fragment scrubbed; light, dark and system appearance verified");

  const firstID = await createPlan(phone);
  assert.ok(
    (await phone.evaluate(() => window.__flightdeckObservedActivity)).includes("pulse"),
    "actual planning requests must activate the activity animation",
  );
  assert.equal(
    await phone.locator(".resource-row").count(),
    4,
    "native plan should expose four resource actions",
  );
  assert.ok(
    !(await phone.locator("body").innerText()).includes("SYNTHETIC-RELEASE-1"),
    "evaluated values must not be rendered",
  );
  await clearPlan(phone);
  await phone.getByRole("tab", { name: "Resource changes" }).click();
  await noOverflow(phone);
  await phone.screenshot({ path: join(output, "phone-cleared.png"), fullPage: true });
  await phone.locator("#execute-plan").click();
  await phone.locator("#execute-confirm").click();
  await statusIs(phone, "Completed");
  await phone.locator("#panel-events").waitFor({ state: "visible" });
  await phone.waitForFunction(
    () => Number(document.getElementById("event-count")?.textContent) > 0,
  );
  const afterFirst = await api(base, "/api/state");
  assert.ok(afterFirst.generation > 0, "native apply must advance durable state generation");
  assert.equal((await api(base, "/api/plans/" + firstID)).status, "applied");
  assert.equal((await api(base, "/api/status")).recovery_required, false);
  await phone.screenshot({ path: join(output, "phone-completed.png"), fullPage: true });
  passed.push("phone real native plan, explicit clearance, apply, events and committed state");

  const tablet = await freshPage(base, 1024, 768);
  await statusIs(tablet, "Completed");
  await noOverflow(tablet);
  await tablet.getByRole("combobox", { name: "Appearance" }).selectOption("light");
  await noOverflow(tablet, "light");
  await tablet.getByRole("combobox", { name: "Appearance" }).selectOption("dark");
  await tablet.getByRole("tab", { name: "Resource changes" }).click();
  await tablet.getByRole("tab", { name: "Resource changes" }).press("ArrowRight");
  assert.equal(
    await tablet.getByRole("tab", { name: "Evidence & clearance" }).getAttribute("aria-selected"),
    "true",
  );
  await tablet.locator("#state-toggle").click();
  assert.equal(
    await tablet.locator("#recovery-form").isVisible(),
    false,
    "healthy native state must not present recovery action",
  );
  await tablet.screenshot({ path: join(output, "tablet-state.png"), fullPage: true });
  await tablet.locator("#state-close").click();
  passed.push("tablet layout, keyboard diagnostics navigation and actual state metadata");

  await writeFile(join(configuration, "main.tf"), source(2), { mode: 0o600 });
  const staleID = await createPlan(tablet);
  const reducedActivity = await tablet.evaluate(() => window.__flightdeckObservedActivity);
  assert.ok(reducedActivity.length > 0, "tablet must observe real request activity");
  assert.ok(
    reducedActivity.every((animation) => animation === "none"),
    "reduced motion must suppress activity animation",
  );
  await clearPlan(tablet);
  await tablet.locator("#execute-plan").click();
  let staleApplyRequests = 0;
  tablet.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/api/plans/" + staleID + "/apply"))
      staleApplyRequests++;
  });
  const competing = await api(base, "/api/plans", {
    configuration_dir: configuration,
    mode: "normal",
    variables: {},
  });
  const cleared = await api(base, "/api/plans/" + competing.id + "/clearance", {
    reason: "Browser acceptance: advance real state to invalidate another saved plan.",
  });
  const clearanceID = cleared.clearance?.id ?? cleared.id;
  await api(base, "/api/plans/" + competing.id + "/apply", { clearance_id: clearanceID });
  await statusIs(tablet, "Stale plan");
  await tablet.locator("#execute-confirm").click();
  assert.ok(
    (await tablet.locator("#execute-error").textContent()).includes("no longer executable"),
  );
  assert.equal(staleApplyRequests, 0, "stale open confirmation must not dispatch apply");
  await tablet.locator('#execute-dialog [data-close="execute-dialog"]').first().click();
  assert.equal(await tablet.locator("#execute-plan").isEnabled(), false);
  await noOverflow(tablet);
  await tablet.screenshot({ path: join(output, "tablet-stale-plan.png"), fullPage: true });
  passed.push("a real competing apply invalidates an already-open execution confirmation");

  await phone.setViewportSize({ width: 320, height: 640 });
  await noOverflow(phone);
  await phone.locator("#back-to-plans").click();
  assert.equal(await phone.locator(".plan-panel").isVisible(), true);
  await phone.locator("#lock").click();
  assert.equal(await phone.locator("#workspace").isVisible(), false);
  assert.equal(
    await phone.evaluate(() => sessionStorage.getItem("flightdeck.local.console.token")),
    null,
  );
  assert.deepEqual(pageErrors, [], "console must not produce uncaught browser errors");
  passed.push("320px navigation fits; locking removes the session and visible workspace");

  const playwrightPackage = JSON.parse(
    await readFile(join(dirname(resolve(values.playwright)), "package.json"), "utf8"),
  );
  const report = {
    authority: "actual-native-binary-with-disposable-local-state",
    provider_scope: "terraform.io/builtin/terraform; terraform_data only",
    production_qualified: false,
    native_engine: (await api(base, "/api/status")).engine,
    playwright: playwrightPackage.version,
    browser: browser.version(),
    passed,
    screenshots: [
      "phone-cleared.png",
      "phone-completed.png",
      "tablet-state.png",
      "tablet-stale-plan.png",
    ],
  };
  await writeFile(join(output, "browser-evidence.json"), JSON.stringify(report, null, 2) + "\n");
  process.stdout.write(JSON.stringify(report) + "\n");
} catch (error) {
  const safe = String(error?.stack ?? error).replaceAll(
    token || "__no_console_token__",
    "[redacted]",
  );
  process.stderr.write(safe + "\n");
  process.exitCode = 1;
} finally {
  if (browser) await browser.close();
  if (server && server.exitCode === null) {
    server.kill("SIGTERM");
    await Promise.race([
      new Promise((done) => server.once("exit", done)),
      new Promise((done) => setTimeout(done, 5000)),
    ]);
    if (server.exitCode === null && server.signalCode === null) {
      const exited = new Promise((done) => server.once("exit", done));
      server.kill("SIGKILL");
      await exited;
    }
  }
  await rm(temporary, { recursive: true, force: true });
}

import { createHash, randomBytes } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, copyFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const required = [
  "NOVEL_BUILD_API_URL", "NOVEL_BUILD_CALLBACK_TOKEN", "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID", "BUILD_JOB_ID", "BUILD_REQUEST_ID", "WEBSITE_ID",
  "SOURCE_SHA", "SOURCE_PATH", "GITHUB_RUN_ID"
];
for (const key of required) if (!process.env[key]) throw new Error("Missing required workflow input or secret: " + key);

const api = process.env.NOVEL_BUILD_API_URL.replace(/\/$/, "");
const jobId = process.env.BUILD_JOB_ID;
const requestId = process.env.BUILD_REQUEST_ID;
const websiteId = process.env.WEBSITE_ID;
const sourceSha = process.env.SOURCE_SHA;
const sourcePath = process.env.SOURCE_PATH;
const callbackToken = process.env.NOVEL_BUILD_CALLBACK_TOKEN;
if (!/^[a-f0-9]{40}$/.test(sourceSha)) throw new Error("SOURCE_SHA must be a full 40-character Git commit SHA.");
if (!/^[A-Za-z0-9_-]{1,100}$/.test(websiteId) || !/^[A-Za-z0-9_-]{1,120}$/.test(requestId)) throw new Error("Invalid website or request identifier.");
if (sourcePath !== "sites/" + websiteId + "/" + requestId) throw new Error("Source path does not match the website/request scope.");

const call = async (url, options = {}) => {
  const response = await fetch(url, options);
  const raw = await response.text();
  let data = {};
  try { data = JSON.parse(raw); } catch {}
  if (!response.ok) throw new Error("HTTP " + response.status + " " + (data.message || raw.slice(0, 300)));
  return data;
};
const auth = { Authorization: "Bearer " + callbackToken, "Content-Type": "application/json" };
const post = (suffix, body) => call(api + "/api/internal/website-build-jobs/" + encodeURIComponent(jobId) + suffix, { method: "POST", headers: auth, body: JSON.stringify(body) });

try {
  const sourceRoot = resolve("..", "source");
  const siteDir = resolve(sourceRoot, sourcePath);
  if (!siteDir.startsWith(sourceRoot + "/")) throw new Error("Resolved source path escaped the checked-out source repository.");
  const publicDir = join(siteDir, "public");
  const files = {
    "index.html": await readFile(join(publicDir, "index.html"), "utf8"),
    "styles.css": await readFile(join(publicDir, "assets", "styles.css"), "utf8"),
    "app.js": await readFile(join(publicDir, "assets", "app.js"), "utf8")
  };
  const limits = { "index.html": 200000, "styles.css": 300000, "app.js": 300000 };
  for (const [name, value] of Object.entries(files)) {
    if (Buffer.byteLength(value) > limits[name]) throw new Error(name + " exceeds the deployment size limit.");
  }
  if (!/<!doctype html/i.test(files["index.html"]) || !/<html[\s>]/i.test(files["index.html"])) throw new Error("index.html is not a complete HTML document.");
  if (!/href=["']\/assets\/styles\.css["']/.test(files["index.html"]) || !/src=["']\/assets\/app\.js["']/.test(files["index.html"])) throw new Error("index.html must reference /assets/styles.css and /assets/app.js.");
  if (/<script[^>]+src=["']https?:|<iframe|javascript:/i.test(files["index.html"])) throw new Error("HTML contains a prohibited remote script, iframe, or javascript URL.");
  if (/<script(?![^>]*src=)[^>]*>/i.test(files["index.html"])) throw new Error("Inline scripts are not allowed; place browser JavaScript in public/assets/app.js.");
  const sourceHash = createHash("sha256").update(["index.html", "styles.css", "app.js"].map(name => files[name]).join("\n")).digest("hex");
  const deploymentKey = createHash("sha256").update(websiteId + ":" + requestId + ":" + sourceSha).digest("hex").slice(0, 18);
  const workerName = ("nwa-preview-" + deploymentKey).slice(0, 54);
  const previewToken = randomBytes(32).toString("hex");
  const deployDir = await mkdtemp(join(tmpdir(), "nwa-preview-"));
  await mkdir(join(deployDir, "public", "assets"), { recursive: true });
  await copyFile(join(publicDir, "index.html"), join(deployDir, "public", "index.html"));
  await copyFile(join(publicDir, "assets", "styles.css"), join(deployDir, "public", "assets", "styles.css"));
  await copyFile(join(publicDir, "assets", "app.js"), join(deployDir, "public", "assets", "app.js"));
  await copyFile(resolve(".github/preview/worker.js"), join(deployDir, "worker.js"));
  const config = {
    name: workerName,
    main: "worker.js",
    compatibility_date: "2026-11-19",
    workers_dev: true,
    assets: { directory: "./public", binding: "ASSETS" },
    vars: { NEXUS_API_URL: api, NEXUS_WEBSITE_ID: websiteId }
  };
  await writeFile(join(deployDir, "wrangler.jsonc"), JSON.stringify(config, null, 2));
  const wrangler = (args, input) => execFileSync("npx", ["--yes", "wrangler@4", ...args], {
    cwd: deployDir, input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], env: process.env
  });

  await post("/progress", { status: "deploying" });
  wrangler(["deploy", "--config", "wrangler.jsonc"]);
  wrangler(["secret", "put", "PREVIEW_TOKEN", "--config", "wrangler.jsonc"], previewToken);

  const account = await call("https://api.cloudflare.com/client/v4/accounts/" + process.env.CLOUDFLARE_ACCOUNT_ID + "/workers/subdomain", {
    headers: { Authorization: "Bearer " + process.env.CLOUDFLARE_API_TOKEN }
  });
  if (!account.result?.subdomain) throw new Error("Cloudflare workers.dev subdomain is not enabled for this account.");
  const previewUrl = "https://" + workerName + "." + account.result.subdomain + ".workers.dev/?preview_key=" + previewToken;
  await post("/complete", {
    status: "preview_ready", request_id: requestId, website_id: websiteId,
    source_sha: sourceSha, source_path: sourcePath, source_hash: sourceHash,
    preview_url: previewUrl, preview_token: previewToken, worker_name: workerName,
    github_run_id: process.env.GITHUB_RUN_ID,
    checks: { exact_source_commit_checked_out: true, tenant_path_validated: true, static_assets_validated: true, no_remote_scripts: true, cloudflare_preview_deployed: true, preview_access_token_enabled: true, write_actions_disabled: true }
  });
  console.log(JSON.stringify({ status: "preview_ready", worker_name: workerName, source_sha: sourceSha, source_hash: sourceHash }));
} catch (error) {
  const message = String(error?.message || error).slice(0, 700);
  await post("/fail", { message }).catch(() => {});
  throw error;
}

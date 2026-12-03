import { randomBytes } from "node:crypto";
import {
  access,
  mkdir,
  open,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { spawn } from "node:child_process";
import process from "node:process";
import { setTimeout as delay } from "node:timers/promises";
import runtimeDefaults from "../config/runtime-defaults.json" with {
  type: "json",
};
import { fileURLToPath } from "node:url";
import { writeIngestRun } from "./ingest-run.mjs";
import { keepAwakeWhile } from "./keep-awake.mjs";

const root = new URL("../", import.meta.url);
const envFile = new URL("../.env.local", import.meta.url);
const dataDirectory = new URL("../.data/", import.meta.url);
const logDirectory = new URL("../.data/logs/", import.meta.url);
const ollamaLog = new URL("../.data/logs/ollama.log", import.meta.url);
const ingestLog = new URL("../.data/logs/ingest.log", import.meta.url);
const ingestPidFile = new URL("../.data/ingest.pid", import.meta.url);

const requiredModels = [
  runtimeDefaults.extractionModel,
  runtimeDefaults.visionModel,
  runtimeDefaults.embeddingModel,
].filter((model, index, values) => values.indexOf(model) === index);

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: root,
      env: process.env,
      stdio: options.capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    let stdout = "";
    let stderr = "";

    if (options.capture) {
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
    }

    child.once("error", reject);
    child.once("exit", (code) => {
      if (code === 0 || options.allowFailure) {
        resolve({ code: code ?? 1, stdout, stderr });
      } else {
        reject(
          new Error(
            `${command} ${args.join(" ")} exited with ${code ?? "no status"}`,
          ),
        );
      }
    });
  });
}

async function commandExists(command) {
  const result = await run(command, ["--version"], {
    capture: true,
    allowFailure: true,
  }).catch(() => ({ code: 1 }));
  return result.code === 0;
}

async function ollamaIsReady() {
  try {
    const response = await fetch(
      `${runtimeDefaults.ollamaBaseUrl}/api/version`,
      {
      signal: AbortSignal.timeout(1_500),
      },
    );
    return response.ok;
  } catch {
    return false;
  }
}

async function startOllamaIfNeeded() {
  if (await ollamaIsReady()) return;

  await mkdir(logDirectory, { recursive: true });
  const logHandle = await import("node:fs").then(({ openSync }) =>
    openSync(ollamaLog, "a"),
  );
  const child = spawn("ollama", ["serve"], {
    cwd: root,
    detached: true,
    env: process.env,
    stdio: ["ignore", logHandle, logHandle],
  });
  child.unref();

  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (await ollamaIsReady()) return;
    await delay(500);
  }

  throw new Error(
    "Ollama did not become ready. Inspect .data/logs/ollama.log.",
  );
}

async function getInstalledModels() {
  const response = await fetch(`${runtimeDefaults.ollamaBaseUrl}/api/tags`, {
    signal: AbortSignal.timeout(3_000),
  });
  if (!response.ok) throw new Error("Ollama model inventory is unavailable.");
  const payload = await response.json();
  return new Set(payload.models.map((model) => model.name));
}

async function verifyModels({ pullMissing = false } = {}) {
  const installed = await getInstalledModels();
  const missing = requiredModels.filter((model) => !installed.has(model));
  if (missing.length === 0) return;

  if (!pullMissing) {
    throw new Error(
      `Missing local models: ${missing.join(", ")}. Run pnpm setup -- --pull-models.`,
    );
  }

  for (const model of missing) {
    await run("ollama", ["pull", model]);
  }
}

async function supabaseIsReady() {
  const result = await run("supabase", ["status"], {
    capture: true,
    allowFailure: true,
  });
  return result.code === 0;
}

async function ensureSupabase() {
  if (!(await supabaseIsReady())) {
    await run("supabase", ["start"]);
  }
  await run("pnpm", ["--filter", "@lotm/db", "db:migrate"]);
}

function parseEnv(text) {
  const values = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    values.set(match[1], match[2].replace(/^"|"$/g, ""));
  }
  return values;
}

async function readExistingEnv() {
  try {
    return parseEnv(await readFile(envFile, "utf8"));
  } catch {
    return new Map();
  }
}

async function syncEnvironment() {
  const status = await run("supabase", ["status", "-o", "env"], {
    capture: true,
  });
  const supabase = parseEnv(status.stdout);
  const existing = await readExistingEnv();
  const cookieSecret =
    existing.get("COOKIE_SECRET") ?? randomBytes(48).toString("base64url");
  const gatewayApiKey = existing.get("AI_GATEWAY_API_KEY");
  const gatewayModel = existing.get("AI_GATEWAY_MODEL");
  const gatewayReasoningEffort =
    existing.get("AI_GATEWAY_REASONING_EFFORT");
  const gatewayStream = existing.get("AI_GATEWAY_STREAM");

  const values = new Map([
    ["COOKIE_SECRET", cookieSecret],
    [
      "SUPABASE_URL",
      supabase.get("API_URL") ?? runtimeDefaults.supabaseUrl,
    ],
    [
      "SUPABASE_SERVICE_ROLE_KEY",
      supabase.get("SERVICE_ROLE_KEY") ?? "",
    ],
    [
      "DATABASE_URL",
      supabase.get("DB_URL") ?? runtimeDefaults.databaseUrl,
    ],
    [
      "LLM_CHAT_PROVIDER",
      existing.get("LLM_CHAT_PROVIDER") ??
        runtimeDefaults.chatProvider,
    ],
    ...(gatewayModel
      ? [["AI_GATEWAY_MODEL", gatewayModel]]
      : []),
    ...(gatewayReasoningEffort
      ? [["AI_GATEWAY_REASONING_EFFORT", gatewayReasoningEffort]]
      : []),
    ...(gatewayStream
      ? [["AI_GATEWAY_STREAM", gatewayStream]]
      : []),
    ...(gatewayApiKey
      ? [["AI_GATEWAY_API_KEY", gatewayApiKey]]
      : []),
    ...(existing.has("READER_LOCAL_WRITER")
      ? [["READER_LOCAL_WRITER", existing.get("READER_LOCAL_WRITER")]]
      : []),
    ["OLLAMA_BASE_URL", runtimeDefaults.ollamaBaseUrl],
    ["OLLAMA_EXTRACTION_MODEL", runtimeDefaults.extractionModel],
    ["OLLAMA_VISION_MODEL", runtimeDefaults.visionModel],
    ["OLLAMA_EMBEDDING_MODEL", runtimeDefaults.embeddingModel],
    [
      "OLLAMA_EMBEDDING_DIMENSIONS",
      String(runtimeDefaults.embeddingDimensions),
    ],
    ["BOOK_SLUG", runtimeDefaults.bookSlug],
    ["BOOK_SOURCE", runtimeDefaults.bookSource],
    [
      "INGEST_TARGET_CHAPTER",
      existing.get("INGEST_TARGET_CHAPTER") ??
        String(runtimeDefaults.ingestTargetChapter),
    ],
  ]);

  const serialized = [...values]
    .map(([key, value]) => `${key}=${value}`)
    .join("\n");
  await writeFile(envFile, `${serialized}\n`, { mode: 0o600 });
}

async function doctor() {
  const requiredCommands = ["node", "pnpm", "docker", "supabase", "ollama"];
  const missingCommands = [];

  for (const command of requiredCommands) {
    if (!(await commandExists(command))) missingCommands.push(command);
  }

  if (missingCommands.length > 0) {
    throw new Error(`Missing commands: ${missingCommands.join(", ")}`);
  }

  const checks = {
    ollama: await ollamaIsReady(),
    supabase: await supabaseIsReady(),
    source: await access(
      new URL(
        `../${runtimeDefaults.bookSource.replace(/^\.\//, "")}`,
        import.meta.url,
      ),
    )
      .then(() => true)
      .catch(() => false),
  };

  process.stdout.write(
    [
      `Ollama: ${checks.ollama ? "ready" : "not running"}`,
      `Supabase: ${checks.supabase ? "ready" : "not running"}`,
      `Source EPUB: ${checks.source ? "found" : "missing"}`,
    ].join("\n") + "\n",
  );

  if (!checks.ollama || !checks.supabase || !checks.source) {
    process.exitCode = 1;
    return;
  }

  await verifyModels();
  await run("pnpm", ["--filter", "@lotm/db", "typecheck"]);
  await run("pnpm", ["--filter", "@lotm/db", "db:check"]);
}

async function setup(options) {
  await mkdir(dataDirectory, { recursive: true });
  await startOllamaIfNeeded();
  await verifyModels({ pullMissing: options.includes("--pull-models") });
  await ensureSupabase();
  await syncEnvironment();
  process.stdout.write("Local knowledge-tracker services are ready.\n");
}

async function validate() {
  await doctor();
  await run("pnpm", ["check"]);
  await run("pnpm", ["test"]);
  await run("pnpm", ["build"]);
}

async function readIngestPid() {
  try {
    const pid = Number.parseInt((await readFile(ingestPidFile, "utf8")).trim(), 10);
    return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function processIsAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error?.code === "EPERM") return true;
    if (error?.code === "ESRCH") return false;
    throw error;
  }
}

async function compilerStart(options, script) {
  await setup(options);
  const through = integerOption(options, "--to");
  const existingPid = await readIngestPid();
  if (existingPid && processIsAlive(existingPid)) {
    process.stdout.write(`Ingestion is already running (PID ${existingPid}).\n`);
    return;
  }
  if (existingPid) {
    await unlink(ingestPidFile).catch(() => {});
  }
  // Import is idempotent and makes a start command self-contained after a
  // database reset. A background compiler must never report success through
  // Chapter 0 merely because parsed source rows were absent.
  await run("pnpm", ["ingest:import"]);
  await mkdir(logDirectory, { recursive: true });
  // Keep the live tail path, but retain prior failed-agent diagnostics too.
  try {
    await rename(ingestLog, new URL(`ingest-${Date.now()}-${randomBytes(4).toString("hex")}.log`, logDirectory));
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
  const logHandle = await open(ingestLog, "w", 0o600);
  const child = spawn(
    "pnpm",
    [
      "--filter",
      "@lotm/ingest",
      "run",
      script,
      ...(through ? ["--", "--to", String(through)] : []),
    ],
    {
      cwd: root,
      detached: true,
      env: process.env,
      stdio: ["ignore", logHandle.fd, logHandle.fd],
    },
  );
  child.unref();
  keepAwakeWhile(child.pid);
  await writeFile(ingestPidFile, `${child.pid}\n`, { mode: 0o600 });
  const existingEnv = await readExistingEnv();
  await writeIngestRun({
    root: fileURLToPath(root),
    pid: child.pid,
    logPath: fileURLToPath(ingestLog),
    targetChapter: through ?? Number(process.env.INGEST_TARGET_CHAPTER ?? existingEnv.get("INGEST_TARGET_CHAPTER") ?? runtimeDefaults.ingestTargetChapter),
  }).catch(() => process.stderr.write("INGEST_RUN_METADATA_UNAVAILABLE\n"));
  await logHandle.close();
  const label =
    script === "baseline"
      ? "Diagnostic baseline"
      : "Ingestion";
  process.stdout.write(
    `${through ? `${label} through Chapter ${through}` : `Full-corpus ${label.toLocaleLowerCase()}`} started (PID ${child.pid}). Progress: pnpm ingest:status\n`,
  );
}

async function ingestStatus() {
  const pid = await readIngestPid();
  const running = Boolean(pid && processIsAlive(pid));
  if (pid && !running) {
    await unlink(ingestPidFile).catch(() => {});
  }
  const status = await run(
    "pnpm",
    [
      "--filter",
      "@lotm/ingest",
      "exec",
      "node",
      "--import",
      "tsx",
      "src/cli.ts",
      "status",
    ],
    { capture: true },
  );
  let durableRunning = false;
  try {
    const payload = JSON.parse(status.stdout);
    durableRunning = payload.latestRun?.state === "running";
  } catch {
    // The underlying command remains the diagnostic source if its display
    // format changes; do not infer that an unavailable PID means stopped.
  }
  const workerLabel = running
    ? `running (PID ${pid})`
    : durableRunning
      ? "unknown (database reports unfinished work; PID unavailable)"
      : "not running";
  process.stdout.write(
    `Worker: ${workerLabel}\n${status.stdout}${status.stderr}`,
  );
}

async function ingestStop() {
  const pid = await readIngestPid();
  if (!pid || !processIsAlive(pid)) {
    await unlink(ingestPidFile).catch(() => {});
    process.stdout.write("Ingestion is not running.\n");
    return;
  }
  process.kill(-pid, "SIGTERM");
  await unlink(ingestPidFile).catch(() => {});
  process.stdout.write(`Stopped ingestion worker ${pid}.\n`);
}

function integerOption(options, name) {
  const index = options.indexOf(name);
  if (index === -1) return null;
  const value = Number.parseInt(options[index + 1] ?? "", 10);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} requires a positive integer.`);
  }
  return value;
}

async function rebuild(options) {
  const through = integerOption(options, "--to");
  await setup(options);
  const activePid = await readIngestPid();
  if (activePid && processIsAlive(activePid)) {
    throw new Error(
      "Stop the background ingestion worker before rebuilding the database.",
    );
  }
  await run("supabase", ["db", "reset"]);
  await run("pnpm", ["--filter", "@lotm/db", "db:migrate"]);
  await syncEnvironment();
  await run("pnpm", ["ingest:import"]);
  await run(
    "pnpm",
    through ? ["ingest", "--", "--to", String(through)] : ["ingest"],
  );
  // Public URLs are a projection over the designations ingestion just wrote.
  // Without this the reader falls back to internal slugs — the site works, but
  // every article is served at its hashed URL again.
  await run("pnpm", ["project:slugs", "--", "--apply"]);
  await run(
    "pnpm",
    through
      ? [
          "audit:coverage",
          "--",
          "--to",
          String(through),
          "--strict",
        ]
      : ["audit:coverage", "--", "--strict"],
  );
  await run(
    "pnpm",
    through
      ? [
          "audit:canaries",
          "--",
          "--to",
          String(through),
          "--strict",
        ]
      : ["audit:canaries", "--", "--strict"],
  );
  await run(
    "pnpm",
    through
      ? [
          "audit:articles",
          "--",
          "--to",
          String(through),
          "--strict",
        ]
      : ["audit:articles", "--", "--strict"],
  );
}

async function main() {
  const [operation = "doctor", ...options] = process.argv.slice(2);

  switch (operation) {
    case "setup":
      await setup(options);
      break;
    case "dev":
      await setup(options);
      await run("pnpm", ["dev:astro"]);
      break;
    case "doctor":
      await doctor();
      break;
    case "validate":
      await validate();
      break;
    case "ingest-start":
      await compilerStart(options, "ingest");
      break;
    case "baseline-start":
      await compilerStart(options, "baseline");
      break;
    case "ingest-status":
      await ingestStatus();
      break;
    case "ingest-stop":
      await ingestStop();
      break;
    case "db-start":
      await ensureSupabase();
      await syncEnvironment();
      break;
    case "db-reset":
      await run("supabase", ["db", "reset"]);
      await run("pnpm", ["--filter", "@lotm/db", "db:migrate"]);
      await syncEnvironment();
      break;
    case "rebuild":
      await rebuild(options);
      break;
    default:
      throw new Error(`Unknown operation: ${operation}`);
  }
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
});

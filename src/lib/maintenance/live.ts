import {
  createTelemetryAggregator,
  formatDuration,
  formatEta,
  formatTokens,
  formatUsd,
  type PricingMap,
  type TelemetrySnapshot,
} from "./telemetry";
import type { MaintenanceStatus } from "./status";

/**
 * Client controller for the maintenance page's live agentic-work view. It
 * subscribes to the log tail, aggregates in the browser, and paints into the
 * server-rendered skeleton. Strictly read-only observation of the compiler.
 */

interface StreamStatus {
  serverTimeMs: number;
  workerPid: number | null;
  workerAlive: boolean;
  workerStartedAtMs: number | null;
  targetChapter: number | null;
  logPath: string;
  runBound: boolean;
  database: MaintenanceStatus | null;
  log: {
    exists: boolean;
    size: number;
    mtimeMs: number | null;
    birthtimeMs: number | null;
  };
}

type StreamState = "connecting" | "live" | "reconnecting";

function slot(root: HTMLElement, name: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(`[data-live="${name}"]`);
  if (!element) throw new Error(`MAINTENANCE_LIVE_SLOT_MISSING:${name}`);
  return element;
}

function progressSlot(root: HTMLElement, name: string): HTMLProgressElement {
  const element = slot(root, name);
  if (!(element instanceof HTMLProgressElement)) {
    throw new Error(`MAINTENANCE_LIVE_PROGRESS_SLOT_INVALID:${name}`);
  }
  return element;
}

function cell(text: string): HTMLTableCellElement {
  const td = document.createElement("td");
  td.textContent = text;
  return td;
}

function costText(estCostUsd: number, unpricedCalls: number): string {
  if (unpricedCalls > 0 && estCostUsd === 0) return "—";
  return `${formatUsd(estCostUsd)}${unpricedCalls > 0 ? "+" : ""}`;
}

function agoText(nowMs: number, thenMs: number): string {
  return `${formatDuration(Math.max(0, nowMs - thenMs))} ago`;
}

function clockText(atMs: number): string {
  return new Date(atMs).toLocaleTimeString("en-US", {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

async function fetchPricing(): Promise<{
  prices: PricingMap;
  source: string;
}> {
  try {
    const response = await fetch("/api/maintenance/pricing");
    if (!response.ok) throw new Error("PRICING_UNAVAILABLE");
    const payload = (await response.json()) as {
      source?: string;
      prices?: PricingMap;
    };
    return {
      prices: payload.prices ?? {},
      source: payload.source ?? "unavailable",
    };
  } catch {
    return { prices: {}, source: "unavailable" };
  }
}

export async function mountMaintenanceLive(root: HTMLElement) {
  let expectedChapters = Number.parseInt(
    root.dataset.expectedChapters ?? "",
    10,
  );

  const pricing = await fetchPricing();
  const aggregator = createTelemetryAggregator(pricing.prices);

  const chips = {
    worker: slot(root, "chip-worker"),
    stream: slot(root, "chip-stream"),
    pricing: slot(root, "chip-pricing"),
  };
  const slots = {
    runElapsed: slot(root, "run-elapsed"),
    lastActivity: slot(root, "last-activity"),
    phaseTitle: slot(root, "phase-title"),
    phaseState: slot(root, "phase-state"),
    phaseElapsed: slot(root, "phase-elapsed"),
    snapshotProgress: slot(root, "snapshot-progress"),
    snapshotCount: slot(root, "snapshot-count"),
    snapshotBar: progressSlot(root, "snapshot-bar"),
    inflight: slot(root, "inflight"),
    calls: slot(root, "calls"),
    tokens: slot(root, "tokens"),
    cost: slot(root, "cost"),
    retries: slot(root, "retries"),
    modelTime: slot(root, "model-time"),
    pace: slot(root, "pace"),
    eta: slot(root, "eta"),
    failedTime: slot(root, "failed-time"),
    projection: slot(root, "projection"),
    phases: slot(root, "phases"),
    chapters: slot(root, "chapters"),
    retryCodes: slot(root, "retry-codes"),
    retryRecent: slot(root, "retry-recent"),
    controls: slot(root, "controls"),
    feed: slot(root, "feed"),
    summaryNote: slot(root, "summary-note"),
    target: slot(root, "target"),
    runSource: slot(root, "run-source"),
    connectionAnnouncement: slot(root, "connection-announcement"),
    databaseNotice: slot(root, "database-notice"),
    readerNotice: slot(root, "reader-notice"),
    parsed: slot(root, "boundary-parsed"),
    published: slot(root, "boundary-published"),
    reader: slot(root, "boundary-reader"),
    expected: slot(root, "boundary-expected"),
    runs: slot(root, "runs"),
    models: slot(root, "models"),
  };

  chips.pricing.textContent =
    pricing.source === "unavailable"
      ? "pricing unavailable"
      : `pricing · ${pricing.source}`;
  chips.pricing.dataset.state =
    pricing.source === "unavailable" ? "warn" : "ok";

  let status: StreamStatus | null = null;
  let streamState: StreamState = "connecting";
  let renderedFeedVersion = -1;
  let renderQueued = false;
  let renderedDatabase = "";

  const setChip = (
    element: HTMLElement,
    text: string,
    state: "ok" | "warn" | "off",
  ) => {
    element.textContent = text;
    element.dataset.state = state;
  };

  const renderChips = () => {
    if (status) {
      if (status.workerAlive) {
        setChip(chips.worker, `worker · PID ${status.workerPid}`, "ok");
      } else {
        setChip(chips.worker, "worker stopped", "off");
      }
    }
    setChip(
      chips.stream,
      streamState === "live"
        ? "stream · live"
        : streamState === "connecting"
          ? "stream · connecting…"
          : "stream · reconnecting…",
      streamState === "live" ? "ok" : "warn",
    );
    const announcement = `${chips.worker.textContent}. ${chips.stream.textContent}.`;
    if (slots.connectionAnnouncement.textContent !== announcement) slots.connectionAnnouncement.textContent = announcement;
  };

  const renderDatabase = () => {
    slots.target.textContent = status?.targetChapter ? `Chapter ${status.targetChapter}` : "Unknown";
    slots.runSource.textContent = status
      ? `${status.runBound ? "Current run" : "Unbound log · target unavailable"} · ${status.logPath}`
      : "Connecting to the current run…";
    const value = status?.database;
    if (!value) return;
    const serialized = JSON.stringify(value);
    if (serialized === renderedDatabase) return;
    renderedDatabase = serialized;
    slots.databaseNotice.hidden = value.available;
    slots.readerNotice.hidden = !value.available || (value.book?.readerReady ?? 0) > 0;
    slots.parsed.textContent = String(value.book?.parsed ?? "—");
    slots.published.textContent = String(value.book?.published ?? "—");
    slots.reader.textContent = String(value.book?.readerReady ?? "—");
    slots.expected.textContent = String(value.book?.expected ?? "—");
    expectedChapters = value.book?.expected ?? NaN;
    const rows = document.createDocumentFragment();
    for (const run of value.runs) {
      const row = document.createElement("tr");
      const state = cell(run.state); state.dataset.state = run.state;
      const duration = cell(run.startedAt !== null && run.finishedAt !== null
        ? formatDuration(run.finishedAt - run.startedAt) : "—");
      if (run.startedAt !== null && run.state === "running") duration.dataset.runStarted = String(run.startedAt);
      row.append(cell(String(run.chapter ?? "—")), cell(run.stage), state, duration,
        cell(String(run.accepted)), cell(run.diagnostic ?? "—"));
      rows.append(row);
    }
    if (!value.runs.length) {
      const row = document.createElement("tr"); const empty = cell(value.available ? "No runs recorded yet." : "Run status unavailable.");
      empty.colSpan = 6; row.append(empty); rows.append(row);
    }
    slots.runs.replaceChildren(rows);
    const models = document.createDocumentFragment();
    for (const model of value.models) {
      const row = document.createElement("tr");
      row.append(cell(model.role), cell(model.provider), cell(model.tag), cell(String(model.dimensions ?? "—")));
      models.append(row);
    }
    slots.models.replaceChildren(models);
  };

  const renderTimers = (snapshot: TelemetrySnapshot) => {
    const nowMs = Date.now();
    const alive = status?.workerAlive ?? false;
    const startedAtMs = status?.workerStartedAtMs ?? null;
    slots.runElapsed.textContent =
      alive && startedAtMs !== null
        ? formatDuration(nowMs - startedAtMs)
        : alive
          ? "running"
          : "stopped";

    // The log's mtime is the truth of the worker's last write; live event
    // arrivals only refine it between status polls.
    const lastActivityMs = Math.max(
      status?.log.mtimeMs ?? 0,
      snapshot.lastEventAtMs ?? 0,
    );
    slots.lastActivity.textContent =
      lastActivityMs === 0 ? "—" : agoText(nowMs, lastActivityMs);

    const phase = snapshot.currentPhase;
    if (phase && phase.startStamped) {
      // A stopped worker freezes the phase clock at its last write.
      const endMs = alive ? nowMs : lastActivityMs || nowMs;
      slots.phaseElapsed.textContent = formatDuration(
        Math.max(0, endMs - phase.startedAtMs),
      );
    } else if (phase && alive) {
      // The phase began before this page connected; its true start is unknown.
      slots.phaseElapsed.textContent = `≥ ${formatDuration(
        Math.max(0, nowMs - phase.startedAtMs),
      )}`;
    } else {
      slots.phaseElapsed.textContent = "—";
    }

    const inFlight = snapshot.inFlight;
    if (inFlight && alive) {
      const streamed =
        inFlight.outputChars === null
          ? ""
          : ` · ${formatTokens(inFlight.outputChars)} chars streamed`;
      slots.inflight.textContent = `model call in flight · ${inFlight.operation} · ${inFlight.model} · ${formatDuration(nowMs - inFlight.startedAtMs)}${streamed}`;
      slots.inflight.hidden = false;
    } else if (alive && snapshot.lastUsageAtMs !== null) {
      slots.inflight.textContent = `working · last model response ${agoText(nowMs, snapshot.lastUsageAtMs)}`;
      slots.inflight.hidden = false;
    } else {
      slots.inflight.hidden = true;
    }
  };

  const renderPhaseCard = (snapshot: TelemetrySnapshot) => {
    const phase = snapshot.currentPhase;
    if (!phase) {
      slots.phaseTitle.textContent = "no phase reported yet";
      slots.phaseState.textContent = "—";
      return;
    }
    slots.phaseTitle.textContent = [
      phase.chapter === null ? null : `Chapter ${phase.chapter}`,
      phase.stage,
      phase.pass,
      phase.window === null
        ? null
        : `window ${phase.window}${phase.windows === null ? "" : ` of ${phase.windows}`}`,
    ]
      .filter(Boolean)
      .join(" · ");
    slots.phaseState.textContent = phase.state;
    slots.phaseState.dataset.state = phase.state;
  };

  const renderSnapshotProgress = (snapshot: TelemetrySnapshot) => {
    const phase = snapshot.currentPhase;
    const item = phase?.item ?? null;
    const items = phase?.items ?? null;
    const visible =
      phase?.stage === "snapshot" &&
      item !== null &&
      items !== null &&
      item <= items;
    slots.snapshotProgress.hidden = !visible;
    if (!visible || !phase || item === null || items === null) return;

    slots.snapshotCount.textContent = `${item}/${items}`;
    slots.snapshotBar.max = items;
    slots.snapshotBar.value = item;
    slots.snapshotBar.setAttribute(
      "aria-valuetext",
      `${phase.chapter === null ? "Chapter" : `Chapter ${phase.chapter}`} snapshot ${item} of ${items}, ${phase.state}`,
    );
  };

  const renderStats = (snapshot: TelemetrySnapshot) => {
    slots.calls.textContent = String(snapshot.totals.calls);
    slots.tokens.textContent = `${formatTokens(snapshot.totals.inputTokens)} / ${formatTokens(snapshot.totals.outputTokens)}`;
    slots.cost.textContent = costText(
      snapshot.totals.estCostUsd,
      snapshot.totals.unpricedCalls,
    );
    slots.retries.textContent = String(snapshot.totals.retries);
    slots.retries.dataset.tone =
      snapshot.totals.retries > 0 ? "warn" : "ok";
    slots.modelTime.textContent = formatDuration(
      snapshot.totals.durationMs,
    );

    // Only fully reader-ready, observed chapters can support a projection;
    // a partial first chapter must not imply a complete-book price.
    const basis = snapshot.chapters.filter(chapter => chapter.unpricedCalls === 0 &&
      chapter.chapter <= (status?.database?.book?.readerReady ?? 0) &&
      chapter.chapter < (snapshot.pace.currentChapter ?? 0));
    if (basis.length === 0 || !Number.isFinite(expectedChapters)) {
      slots.projection.textContent = "—";
    } else {
      const average =
        basis.reduce((sum, chapter) => sum + chapter.estCostUsd, 0) /
        basis.length;
      slots.projection.textContent = `≈ ${formatUsd(average * expectedChapters)}`;
    }

    const failures = snapshot.failures;
    if (failures.count === 0) {
      slots.failedTime.textContent = "none";
      slots.failedTime.dataset.tone = "ok";
    } else {
      const top = failures.byClass[0];
      slots.failedTime.textContent = `${formatDuration(failures.totalMs)} · ${failures.count} attempt${failures.count === 1 ? "" : "s"}${top ? ` · mostly ${top.failureClass}` : ""}`;
      slots.failedTime.dataset.tone = "warn";
    }

    const pace = snapshot.pace;
    const target = status?.targetChapter ?? null;
    const readerReady = status?.database?.book?.readerReady ?? 0;
    if (pace.currentChapter === null) {
      slots.pace.textContent = "—";
      slots.eta.textContent = "—";
    } else {
      slots.pace.textContent =
        pace.msPerChapter === null
          ? `ch ${pace.currentChapter} · measuring…`
          : `ch ${pace.currentChapter} · ≈ ${formatDuration(pace.msPerChapter)}/ch`;
      slots.eta.textContent = target !== null && readerReady >= target ? "Complete"
        : !status?.workerAlive ? "Worker stopped"
        : pace.msPerChapter !== null && target !== null
          ? `≈ ${formatEta(Math.max(0, target - readerReady) * pace.msPerChapter)}`
          : "Measuring…";
    }
  };

  const renderPhases = (snapshot: TelemetrySnapshot) => {
    const body = document.createDocumentFragment();
    for (const operation of snapshot.operations) {
      const row = document.createElement("tr");
      row.append(
        cell(operation.operation),
        cell(String(operation.calls)),
        cell(String(operation.retries)),
        cell(formatTokens(operation.inputTokens)),
        cell(formatTokens(operation.outputTokens)),
        cell(
          operation.calls === 0
            ? "—"
            : formatDuration(operation.durationMs / operation.calls),
        ),
        cell(formatDuration(operation.durationMs)),
        cell(costText(operation.estCostUsd, operation.unpricedCalls)),
      );
      if (operation.retries > 0) row.dataset.tone = "warn";
      body.append(row);
    }
    slots.phases.replaceChildren(body);
  };

  const renderChapters = (snapshot: TelemetrySnapshot) => {
    const body = document.createDocumentFragment();
    for (const chapter of snapshot.chapters) {
      const row = document.createElement("tr");
      row.append(
        cell(String(chapter.chapter)),
        cell(String(chapter.calls)),
        cell(String(chapter.retries)),
        cell(formatTokens(chapter.inputTokens)),
        cell(formatTokens(chapter.outputTokens)),
        cell(formatDuration(chapter.durationMs)),
        cell(costText(chapter.estCostUsd, chapter.unpricedCalls)),
      );
      body.append(row);
    }
    slots.chapters.replaceChildren(body);
  };

  const renderRetries = (snapshot: TelemetrySnapshot) => {
    const codes = document.createDocumentFragment();
    if (snapshot.retriesByCode.length === 0) {
      const item = document.createElement("li");
      item.textContent = "No retries this run.";
      item.dataset.tone = "ok";
      codes.append(item);
    }
    for (const { failureCode, count } of snapshot.retriesByCode) {
      const item = document.createElement("li");
      const label = document.createElement("code");
      label.textContent = failureCode;
      const badge = document.createElement("b");
      badge.textContent = `×${count}`;
      item.append(badge, label);
      codes.append(item);
    }
    slots.retryCodes.replaceChildren(codes);

    const recent = document.createDocumentFragment();
    for (const retry of snapshot.recentRetries) {
      const item = document.createElement("li");
      item.dataset.tone =
        retry.retry >= retry.maxRetries ? "fail" : "warn";
      item.textContent = `${retry.stamped ? clockText(retry.atMs) : "backlog"} · retry ${retry.retry}/${retry.maxRetries} · ${retry.failureCode} · ${retry.operation}`;
      recent.append(item);
    }
    slots.retryRecent.replaceChildren(recent);

    const controls = document.createDocumentFragment();
    if (snapshot.controls.length === 0) {
      const item = document.createElement("li");
      item.textContent = "No agent-loop interventions this run.";
      item.dataset.tone = "ok";
      controls.append(item);
    }
    for (const control of snapshot.controls) {
      const item = document.createElement("li");
      item.dataset.tone = "warn";
      item.textContent = `${control.stamped ? clockText(control.atMs) : "backlog"} · ${control.action} · ${control.reason}${control.turn === null ? "" : ` · turn ${control.turn}`}`;
      controls.append(item);
    }
    slots.controls.replaceChildren(controls);
  };

  const renderFeed = (snapshot: TelemetrySnapshot) => {
    if (snapshot.feedVersion === renderedFeedVersion) return;
    renderedFeedVersion = snapshot.feedVersion;
    const entries = document.createDocumentFragment();
    for (const entry of snapshot.feed) {
      const item = document.createElement("li");
      item.dataset.tone = entry.tone;
      const time = document.createElement("time");
      time.textContent = entry.stamped ? clockText(entry.atMs) : "backlog";
      const kind = document.createElement("span");
      kind.className = "audit-feed__kind";
      kind.textContent = entry.kind;
      const text = document.createElement("span");
      text.className = "audit-feed__text";
      text.textContent = entry.text;
      item.append(time, kind, text);
      entries.append(item);
    }
    slots.feed.replaceChildren(entries);
  };

  const renderSummaryNote = (snapshot: TelemetrySnapshot) => {
    if (!snapshot.runSummary) {
      slots.summaryNote.hidden = true;
      return;
    }
    slots.summaryNote.hidden = false;
    slots.summaryNote.textContent = `The worker reported a final run summary: ${String(snapshot.runSummary.calls ?? "?")} calls, ${formatTokens(Number(snapshot.runSummary.inputTokens ?? 0))} in / ${formatTokens(Number(snapshot.runSummary.outputTokens ?? 0))} out.`;
  };

  const render = () => {
    renderQueued = false;
    const snapshot = aggregator.snapshot();
    renderChips();
    renderDatabase();
    renderTimers(snapshot);
    renderPhaseCard(snapshot);
    renderSnapshotProgress(snapshot);
    renderStats(snapshot);
    renderPhases(snapshot);
    renderChapters(snapshot);
    renderRetries(snapshot);
    renderFeed(snapshot);
    renderSummaryNote(snapshot);
  };

  const queueRender = () => {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(render);
  };

  // Recent-runs rows still in flight get a live duration; when the worker is
  // gone their clocks freeze at its last write instead of counting forever.
  const tickRunDurations = () => {
    const alive = status?.workerAlive ?? false;
    const endMs = alive
      ? Date.now()
      : (status?.log.mtimeMs ?? Date.now());
    for (const element of document.querySelectorAll<HTMLElement>(
      "[data-run-started]",
    )) {
      const startedAtMs = Number(element.dataset.runStarted);
      if (!Number.isFinite(startedAtMs)) continue;
      element.textContent =
        endMs > startedAtMs
          ? `${formatDuration(endMs - startedAtMs)}${alive ? "" : " (stale)"}`
          : "…";
    }
  };

  const source = new EventSource("/api/maintenance/stream");
  source.addEventListener("status", (event) => {
    status = JSON.parse((event as MessageEvent<string>).data);
    streamState = "live";
    queueRender();
  });
  source.addEventListener("lines", (event) => {
    const payload = JSON.parse((event as MessageEvent<string>).data) as {
      backlog: boolean;
      atMs: number;
      lines: string[];
    };
    for (const line of payload.lines) {
      aggregator.applyLine(line, payload.atMs, !payload.backlog);
    }
    queueRender();
  });
  source.addEventListener("reset", () => {
    aggregator.reset();
    status = null;
    streamState = "connecting";
    renderedFeedVersion = -1;
    queueRender();
  });
  source.addEventListener("ready", () => {
    streamState = "live";
    queueRender();
  });
  source.addEventListener("error", () => {
    streamState = "reconnecting";
    queueRender();
  });
  source.addEventListener("unavailable", () => {
    streamState = "reconnecting";
    queueRender();
  });
  source.addEventListener("open", () => {
    if (streamState === "reconnecting") streamState = "live";
    queueRender();
  });

  const interval = setInterval(() => {
    renderTimers(aggregator.snapshot());
    renderChips();
    tickRunDurations();
  }, 1_000);
  tickRunDurations();
  render();
  const cleanup = () => { source.close(); clearInterval(interval); };
  window.addEventListener("pagehide", cleanup, { once: true });
  document.addEventListener("astro:before-swap", cleanup, { once: true });
}

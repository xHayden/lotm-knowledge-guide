// Stall detection for scripts/gpu-jobs.mjs. Pure, so tests can drive it with a fake
// clock. See docs/pipeline.md, "GPU job runner".
//
// Between two polls a running job makes progress when its log grows, or when its
// process group or the local model server spends CPU. A job waiting on a model call
// is idle itself, so that call shows only as model-server CPU. A job with no progress
// for the whole stall window is stalled.

// CPU spent between two polls, as a share of the wall time between them, that counts
// as progress. Measured on December 6: a job waiting on a model call and `ollama serve`
// each spent at most 0.2% of one core; a generating `ollama runner`, 4.7% to 61%.
export const ACTIVE_CPU_SHARE = 0.01;

// ps's cumulative CPU time, "[dd-][hh:]mm:ss.cc" (macOS prints minutes:seconds), in seconds.
export function cpuSeconds(text) {
  const [days, clock] = text.includes("-") ? text.split("-") : ["0", text];
  return Number(days) * 86_400 + clock.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

// Returns observe(sample) for one job attempt. A sample is {at, logBytes, cpu}: the
// time in ms, the log's size, and a Map of pid -> CPU seconds for the job's process
// group and the model server. observe returns {quietMs, change}: change is "stalled"
// when the quiet time first reaches limitMs, "resumed" at the first progress after
// that, else null. A gap between polls longer than maxGapMs (the machine slept, or the
// runner was stopped) is not counted as quiet time: only time the runner watched counts.
export function stallTracker({ limitMs, maxGapMs }) {
  let last = null;
  let quietMs = 0;
  let stalled = false;
  return (sample) => {
    let progress = false;
    if (last) {
      const elapsed = sample.at - last.at;
      let spent = 0;
      for (const [pid, cpu] of sample.cpu) spent += Math.max(0, cpu - (last.cpu.get(pid) ?? 0));
      progress = sample.logBytes !== last.logBytes || spent >= ACTIVE_CPU_SHARE * (Math.min(elapsed, maxGapMs) / 1000);
      quietMs = progress ? 0 : quietMs + (elapsed > maxGapMs ? 0 : elapsed);
    }
    last = sample;
    let change = null;
    if (progress && stalled) change = "resumed";
    if (!progress && !stalled && quietMs >= limitMs) change = "stalled";
    if (change) stalled = change === "stalled";
    return { quietMs, change };
  };
}

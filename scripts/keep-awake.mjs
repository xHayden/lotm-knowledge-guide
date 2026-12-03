import { spawn } from "node:child_process";
import process from "node:process";

/**
 * Hold a macOS power assertion for as long as `pid` lives, so an unattended
 * ingestion run is not suspended mid-request. On October 2 a Gateway request
 * stayed in flight across a ~3-day sleep, and its retries were all spent in
 * the half-second after wake.
 *
 * `caffeinate -i -s -w PID` prevents idle sleep, and system sleep while on AC
 * power, and exits by itself when PID exits. It cannot prevent sleep when the
 * laptop lid closes without an external display. Mechanical process
 * management only; `INGEST_CAFFEINATE=0` disables it.
 */
export function keepAwakeWhile(pid) {
  if (process.platform !== "darwin" || process.env.INGEST_CAFFEINATE === "0") {
    return false;
  }
  const assertion = spawn("caffeinate", ["-i", "-s", "-w", String(pid)], {
    detached: true,
    stdio: "ignore",
  });
  assertion.on("error", () => {
    process.stderr.write("INGEST_CAFFEINATE_UNAVAILABLE\n");
  });
  assertion.unref();
  return true;
}

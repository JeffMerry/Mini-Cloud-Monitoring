import { sendHeartbeat } from "../services/heartbeat.service.js";
import { checkHttpEndpointWithRetry } from "../services/http-checker.service.js";
import { recordCheckResult } from "../services/incident.service.js";
import { flushIfDue, getActiveStates, isDatabaseHealthy, loadState, } from "../services/monitor-state.service.js";
// Absorbs small timing differences between cron ticks.
const INTERVAL_TOLERANCE_MS = 5000;
async function checkSingleMonitor(state) {
    const { monitor, lastStartedAt } = state;
    const now = Date.now();
    // Measured from when a check starts. Measuring from when it finished would
    // skip every other cycle.
    if (lastStartedAt !== null &&
        now - lastStartedAt + INTERVAL_TOLERANCE_MS <
            monitor.interval_seconds * 1000) {
        return;
    }
    state.lastStartedAt = now;
    const result = await checkHttpEndpointWithRetry({
        url: monitor.url,
        method: monitor.method,
        timeoutMs: monitor.timeout_ms,
        label: monitor.name,
    });
    await recordCheckResult(state, result);
    console.log(`${monitor.name}: ${result.status} (${result.responseTimeMs ?? "-"} ms)`);
}
export async function runMonitoringCycle() {
    await loadState();
    const results = await Promise.allSettled(getActiveStates().map(checkSingleMonitor));
    const failures = results.filter((result) => result.status === "rejected");
    for (const failure of failures) {
        console.error("Check failed unexpectedly:", failure.reason);
    }
    await flushIfDue();
    // Stay silent when something is wrong, so the outside service raises an alert.
    if (failures.length === 0 && isDatabaseHealthy()) {
        await sendHeartbeat();
    }
}
//# sourceMappingURL=monitor.worker.js.map
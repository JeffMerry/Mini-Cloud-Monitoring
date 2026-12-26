import cron from "node-cron";
import { runMonitoringCycle } from "../workers/monitor.worker.js";
let isRunning = false;
async function runCycle() {
    if (isRunning) {
        console.log("Previous monitoring cycle is still running. Skipping...");
        return;
    }
    isRunning = true;
    try {
        await runMonitoringCycle();
    }
    catch (error) {
        console.error("Monitoring cycle failed:", error);
    }
    finally {
        isRunning = false;
    }
}
export function startMonitoringScheduler() {
    cron.schedule("* * * * *", runCycle);
    console.log("Monitoring scheduler started");
    void runCycle();
}
//# sourceMappingURL=monitor.scheduler.js.map
import "dotenv/config";
import app from "./app.js";
import { startMonitoringScheduler } from "./schedulers/monitor.scheduler.js";
import { flush } from "./services/monitor-state.service.js";
const PORT = process.env.PORT || 5000;
// A database outage does not stop the server. Each cycle tries to connect again.
app.listen(PORT, (error) => {
    if (error) {
        console.error("Server startup failed:", error);
        process.exit(1);
    }
    console.log(`Server is running on http://localhost:${PORT}`);
    startMonitoringScheduler();
});
let isShuttingDown = false;
async function shutdown() {
    if (isShuttingDown) {
        return;
    }
    isShuttingDown = true;
    await flush();
    process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
//# sourceMappingURL=server.js.map
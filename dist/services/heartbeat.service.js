// Tells an outside service that monitoring is alive. That service raises the
// alert when the signal stops, which covers this server going down entirely.
export async function sendHeartbeat() {
    const url = process.env.HEARTBEAT_URL;
    if (!url) {
        return;
    }
    try {
        const response = await fetch(url, {
            signal: AbortSignal.timeout(10000),
        });
        if (!response.ok) {
            console.error(`Heartbeat failed: HTTP ${response.status}`);
        }
    }
    catch (error) {
        // The URL is a secret, so only the reason is logged.
        console.error("Heartbeat failed:", error instanceof Error ? error.name : "Unknown error");
    }
}
//# sourceMappingURL=heartbeat.service.js.map
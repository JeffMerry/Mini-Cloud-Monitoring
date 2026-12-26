import { Router } from "express";
import { isDatabaseHealthy, isStateLoaded, } from "../services/monitor-state.service.js";
const router = Router();
router.get("/", (req, res) => {
    res.status(200).json({
        status: "ok",
    });
});
// Ready once monitors are loaded and results can be saved. Does not query the
// database, so it can be polled without waking it.
router.get("/ready", (req, res) => {
    const ready = isStateLoaded() && isDatabaseHealthy();
    res.status(ready ? 200 : 503).json({
        status: ready ? "ready" : "not ready",
    });
});
export default router;
//# sourceMappingURL=health.routes.js.map
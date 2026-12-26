import type { Incident } from "../repositories/incident.repository.js";
import type { HttpCheckResult } from "./http-checker.service.js";
import {
  addPendingCheck,
  isMonitorKnown,
  markIncidentUnsaved,
  type MonitorState,
} from "./monitor-state.service.js";
import { sendTelegramMessage } from "./telegram.service.js";

// Stop retrying a recovery message once it is too old to be useful.
const RECOVERY_RETRY_WINDOW_MS = 60 * 60 * 1000;

const pendingByMonitor = new Map<string, Promise<unknown>>();

// Scheduled and manual checks can finish together. Handling one result at a
// time per monitor prevents duplicate incidents and notifications.
async function runExclusive<T>(
  monitorId: string,
  task: () => Promise<T>
): Promise<T> {
  const previous = pendingByMonitor.get(monitorId) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(task);

  pendingByMonitor.set(monitorId, current);

  try {
    return await current;
  } finally {
    if (pendingByMonitor.get(monitorId) === current) {
      pendingByMonitor.delete(monitorId);
    }
  }
}

function updateIncident(state: MonitorState, result: HttpCheckResult) {
  const { monitor, incident } = state;
  const isOpen = incident !== null && incident.resolvedAt === null;

  if (result.status === "DOWN" && !isOpen) {
    state.incident = {
      id: null,
      monitorId: monitor.id,
      reason: result.errorMessage,
      startedAt: new Date(),
      resolvedAt: null,
      downNotifiedAt: null,
      recoveryNotifiedAt: null,
    };

    markIncidentUnsaved(state.incident);
    console.log(`Incident opened for ${monitor.name}`);
  }

  if (result.status === "UP" && isOpen) {
    incident.resolvedAt = new Date();

    markIncidentUnsaved(incident);
    console.log(`Incident resolved for ${monitor.name}`);
  }
}

function downMessage(name: string, incident: Incident) {
  return [
    "🔴 Service Down",
    "",
    name,
    "",
    "Status: DOWN",
    `Reason: ${incident.reason ?? "Unknown error"}`,
    `Time: ${incident.startedAt.toISOString()}`,
  ].join("\n");
}

function recoveryMessage(
  name: string,
  incident: Incident,
  resolvedAt: Date,
  responseTimeMs: number | null
) {
  const downtimeSeconds = Math.floor(
    (resolvedAt.getTime() - incident.startedAt.getTime()) / 1000
  );

  return [
    "🟢 Service Recovered",
    "",
    name,
    "",
    "Status: UP",
    `Downtime: ${downtimeSeconds} seconds`,
    `Current Response Time: ${responseTimeMs ?? "-"} ms`,
    `Time: ${resolvedAt.toISOString()}`,
  ].join("\n");
}

async function notify(state: MonitorState, result: HttpCheckResult) {
  const { monitor, incident } = state;

  if (!incident) {
    return;
  }

  const { resolvedAt } = incident;
  let type: "DOWN" | "RECOVERY";
  let message: string;

  if (!resolvedAt) {
    if (incident.downNotifiedAt) {
      return;
    }

    type = "DOWN";
    message = downMessage(monitor.name, incident);
  } else {
    if (
      incident.recoveryNotifiedAt ||
      Date.now() - resolvedAt.getTime() > RECOVERY_RETRY_WINDOW_MS
    ) {
      return;
    }

    type = "RECOVERY";
    message = recoveryMessage(
      monitor.name,
      incident,
      resolvedAt,
      result.responseTimeMs
    );
  }

  try {
    await sendTelegramMessage(message);
  } catch (error) {
    // Not marked as sent, so the next check tries again.
    console.error(
      `Failed to send ${type} notification for ${monitor.name}:`,
      error
    );
    return;
  }

  if (type === "DOWN") {
    incident.downNotifiedAt = new Date();
  } else {
    incident.recoveryNotifiedAt = new Date();
  }

  if (isMonitorKnown(monitor.id)) {
    markIncidentUnsaved(incident);
  }

  console.log(`Telegram ${type} notification sent for ${monitor.name}`);
}

// Works from memory only, so alerts are sent even if the database is down.
export async function recordCheckResult(
  state: MonitorState,
  result: HttpCheckResult
) {
  const check = {
    monitorId: state.monitor.id,
    ...result,
    checkedAt: new Date(),
  };

  await runExclusive(state.monitor.id, async () => {
    // The monitor may have been deleted while it was being checked.
    if (!isMonitorKnown(state.monitor.id)) {
      return;
    }

    addPendingCheck(check);
    updateIncident(state, result);
    await notify(state, result);
  });

  return check;
}

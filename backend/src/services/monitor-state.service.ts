import {
  getRecentIncidents,
  saveIncident,
  type Incident,
} from "../repositories/incident.repository.js";
import {
  getLastCheckTimes,
  saveMonitorChecks,
  type MonitorCheck,
} from "../repositories/monitor-check.repository.js";
import { getAllMonitors } from "../repositories/monitor.repository.js";
import type { Monitor } from "../types/monitor.js";

// Neon suspends an idle database after 5 minutes, and its free plan only has
// enough compute for a database that sleeps most of the time. Monitoring
// therefore runs from memory, and results are written to the database in batches.

export interface MonitorState {
  monitor: Monitor;
  lastStartedAt: number | null;
  incident: Incident | null;
}

const DEFAULT_FLUSH_MINUTES = 30;
// About one week of results for two monitors checked every minute.
const MAX_PENDING_CHECKS = 20000;

const configuredMinutes = Number(process.env.DB_FLUSH_INTERVAL_MINUTES);
const flushIntervalMs =
  (configuredMinutes > 0 ? configuredMinutes : DEFAULT_FLUSH_MINUTES) *
  60 *
  1000;

const states = new Map<string, MonitorState>();
const unsavedIncidents = new Set<Incident>();
let pendingChecks: MonitorCheck[] = [];

let loaded = false;
let lastFlushAt = 0;
let lastFlushFailed = false;
let flushQueue: Promise<unknown> = Promise.resolve();

export function isStateLoaded() {
  return loaded;
}

export function isDatabaseHealthy() {
  return !lastFlushFailed;
}

export function getActiveStates() {
  return [...states.values()].filter((state) => state.monitor.is_active);
}

// Call after a monitor is created or updated.
export function syncMonitor(monitor: Monitor) {
  const state = states.get(monitor.id);

  if (state) {
    state.monitor = monitor;
  } else {
    states.set(monitor.id, {
      monitor,
      lastStartedAt: null,
      incident: null,
    });
  }

  return states.get(monitor.id)!;
}

// Call after a monitor is deleted.
export function forgetMonitor(monitorId: string) {
  states.delete(monitorId);
  pendingChecks = pendingChecks.filter(
    (check) => check.monitorId !== monitorId
  );

  for (const incident of unsavedIncidents) {
    if (incident.monitorId === monitorId) {
      unsavedIncidents.delete(incident);
    }
  }
}

export function isMonitorKnown(monitorId: string) {
  return states.has(monitorId);
}

export async function loadState() {
  if (loaded) {
    return;
  }

  const [monitors, lastCheckTimes, incidents] = await Promise.all([
    getAllMonitors(),
    getLastCheckTimes(),
    getRecentIncidents(),
  ]);

  for (const monitor of monitors) {
    const state = syncMonitor(monitor);

    state.lastStartedAt ??= lastCheckTimes.get(monitor.id) ?? null;
    state.incident ??= incidents.get(monitor.id) ?? null;
  }

  loaded = true;
  lastFlushAt = Date.now();

  console.log(`Loaded ${monitors.length} monitors`);
}

export function addPendingCheck(check: MonitorCheck) {
  pendingChecks.push(check);

  if (pendingChecks.length > MAX_PENDING_CHECKS) {
    pendingChecks.shift();
  }
}

export function markIncidentUnsaved(incident: Incident) {
  unsavedIncidents.add(incident);
}

async function writePending() {
  // Oldest first, so an outage is closed before the next one is opened.
  for (const incident of [...unsavedIncidents]) {
    // Removed before saving: a change made meanwhile adds it again.
    unsavedIncidents.delete(incident);

    try {
      await saveIncident(incident);
    } catch (error) {
      if (isMonitorKnown(incident.monitorId)) {
        unsavedIncidents.add(incident);
      }

      throw error;
    }
  }

  const batch = pendingChecks;

  if (batch.length === 0) {
    return;
  }

  pendingChecks = [];

  try {
    await saveMonitorChecks(batch);
    console.log(`Saved ${batch.length} checks`);
  } catch (error) {
    pendingChecks = [
      ...batch.filter((check) => isMonitorKnown(check.monitorId)),
      ...pendingChecks,
    ].slice(-MAX_PENDING_CHECKS);

    throw error;
  }
}

// Writes everything held in memory. Never throws: unsaved data is kept and
// written by a later flush.
export async function flush(): Promise<boolean> {
  const run = flushQueue.then(async () => {
    try {
      await writePending();

      lastFlushAt = Date.now();
      lastFlushFailed = false;
      return true;
    } catch (error) {
      lastFlushFailed = true;
      console.error("Failed to save monitoring data:", error);
      return false;
    }
  });

  flushQueue = run;

  return run;
}

export async function flushIfDue() {
  const intervalElapsed = Date.now() - lastFlushAt >= flushIntervalMs;

  if (!intervalElapsed && !lastFlushFailed && unsavedIncidents.size === 0) {
    return;
  }

  const saved = await flush();

  // The database is awake now, so also pick up changes made directly in it.
  if (saved && intervalElapsed) {
    await refreshMonitors();
  }
}

async function refreshMonitors() {
  try {
    const known = new Set(states.keys());
    const monitors = await getAllMonitors();
    const current = new Set(monitors.map((monitor) => monitor.id));

    monitors.forEach(syncMonitor);

    for (const id of known) {
      if (!current.has(id)) {
        forgetMonitor(id);
      }
    }
  } catch (error) {
    lastFlushFailed = true;
    console.error("Failed to refresh monitors:", error);
  }
}

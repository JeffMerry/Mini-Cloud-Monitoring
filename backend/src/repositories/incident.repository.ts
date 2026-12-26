import pool from "../config/database.js";

export interface Incident {
  // Null until the incident is stored in the database.
  id: string | null;
  monitorId: string;
  reason: string | null;
  startedAt: Date;
  resolvedAt: Date | null;
  downNotifiedAt: Date | null;
  recoveryNotifiedAt: Date | null;
}

// Creates or updates an incident and its notification logs. Safe to repeat.
export async function saveIncident(incident: Incident) {
  const status = incident.resolvedAt ? "RESOLVED" : "OPEN";

  if (incident.id === null) {
    const result = await pool.query<{ id: string }>(
      `
        INSERT INTO incidents (
          monitor_id,
          reason,
          status,
          started_at,
          resolved_at
        )
        SELECT id, $2::TEXT, $3::TEXT, $4::TIMESTAMPTZ, $5::TIMESTAMPTZ
        FROM monitors
        WHERE id = $1
        ON CONFLICT (monitor_id) WHERE status = 'OPEN'
        DO UPDATE SET reason = EXCLUDED.reason
        RETURNING id
      `,
      [
        incident.monitorId,
        incident.reason,
        status,
        incident.startedAt,
        incident.resolvedAt,
      ]
    );

    // No row means the monitor was deleted.
    if (!result.rows[0]) {
      return;
    }

    incident.id = result.rows[0].id;
  } else if (incident.resolvedAt) {
    await pool.query(
      `
        UPDATE incidents
        SET
          status = 'RESOLVED',
          resolved_at = $2
        WHERE id = $1
      `,
      [incident.id, incident.resolvedAt]
    );
  }

  await saveNotificationLog(incident, "DOWN", incident.downNotifiedAt);
  await saveNotificationLog(
    incident,
    "RECOVERY",
    incident.recoveryNotifiedAt
  );
}

async function saveNotificationLog(
  incident: Incident,
  type: "DOWN" | "RECOVERY",
  sentAt: Date | null
) {
  if (!sentAt) {
    return;
  }

  await pool.query(
    `
      INSERT INTO notification_logs (
        monitor_id,
        incident_id,
        channel,
        type,
        sent_at
      )
      SELECT monitor_id, id, 'TELEGRAM', $2::TEXT, $3::TIMESTAMPTZ
      FROM incidents
      WHERE id = $1
      ON CONFLICT DO NOTHING
    `,
    [incident.id, type, sentAt]
  );
}

// Latest incident per monitor that is open or was resolved in the last hour.
// Older ones no longer need any action.
export async function getRecentIncidents(): Promise<Map<string, Incident>> {
  const result = await pool.query(
    `
      SELECT DISTINCT ON (i.monitor_id)
        i.id,
        i.monitor_id,
        i.reason,
        i.started_at,
        i.resolved_at,
        (
          SELECT MIN(n.sent_at)
          FROM notification_logs n
          WHERE n.incident_id = i.id AND n.type = 'DOWN'
        ) AS down_notified_at,
        (
          SELECT MIN(n.sent_at)
          FROM notification_logs n
          WHERE n.incident_id = i.id AND n.type = 'RECOVERY'
        ) AS recovery_notified_at
      FROM incidents i
      WHERE i.status = 'OPEN'
        OR i.resolved_at >= NOW() - INTERVAL '1 hour'
      ORDER BY i.monitor_id, i.started_at DESC
    `
  );

  return new Map(
    result.rows.map((row) => [
      row.monitor_id,
      {
        id: row.id,
        monitorId: row.monitor_id,
        reason: row.reason,
        startedAt: row.started_at,
        resolvedAt: row.resolved_at,
        downNotifiedAt: row.down_notified_at,
        recoveryNotifiedAt: row.recovery_notified_at,
      },
    ])
  );
}

export async function getIncidentsByMonitor(
  monitorId: string,
  limit: number
) {
  const result = await pool.query(
    `
      SELECT
        id,
        monitor_id,
        started_at,
        resolved_at,
        reason,
        status,
        CASE
          WHEN resolved_at IS NOT NULL THEN
            EXTRACT(EPOCH FROM (resolved_at - started_at))::INTEGER
          ELSE
            EXTRACT(EPOCH FROM (NOW() - started_at))::INTEGER
        END AS duration_seconds
      FROM incidents
      WHERE monitor_id = $1
      ORDER BY started_at DESC
      LIMIT $2
    `,
    [monitorId, limit]
  );

  return result.rows;
}

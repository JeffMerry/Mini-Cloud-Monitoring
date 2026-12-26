import pool from "../config/database.js";

export interface MonitorCheck {
  monitorId: string;
  status: "UP" | "DOWN";
  statusCode: number | null;
  responseTimeMs: number | null;
  errorMessage: string | null;
  checkedAt: Date;
}

// Stores many checks with one statement. Checks of deleted monitors are skipped.
export async function saveMonitorChecks(checks: MonitorCheck[]) {
  await pool.query(
    `
      INSERT INTO monitor_checks (
        monitor_id,
        status,
        status_code,
        response_time_ms,
        error_message,
        checked_at
      )
      SELECT c.*
      FROM UNNEST(
        $1::UUID[],
        $2::TEXT[],
        $3::INTEGER[],
        $4::INTEGER[],
        $5::TEXT[],
        $6::TIMESTAMPTZ[]
      ) AS c (
        monitor_id,
        status,
        status_code,
        response_time_ms,
        error_message,
        checked_at
      )
      JOIN monitors m ON m.id = c.monitor_id
    `,
    [
      checks.map((check) => check.monitorId),
      checks.map((check) => check.status),
      checks.map((check) => check.statusCode),
      checks.map((check) => check.responseTimeMs),
      checks.map((check) => check.errorMessage),
      checks.map((check) => check.checkedAt.toISOString()),
    ]
  );
}

export async function getMonitorChecks(
  monitorId: string,
  period: "24h" | "7d" | "30d",
  limit: number
) {
  const intervalMap = {
    "24h": "24 hours",
    "7d": "7 days",
    "30d": "30 days",
  } as const;

  const interval = intervalMap[period];

  const result = await pool.query(
    `
      SELECT
        id,
        monitor_id,
        status,
        status_code,
        response_time_ms,
        error_message,
        checked_at
      FROM monitor_checks
      WHERE monitor_id = $1
        AND checked_at >= NOW() - $2::INTERVAL
      ORDER BY checked_at ASC
      LIMIT $3
    `,
    [monitorId, interval, limit]
  );

  return result.rows;
}

// Time of the latest check per monitor, in milliseconds.
export async function getLastCheckTimes(): Promise<Map<string, number>> {
  const result = await pool.query<{
    monitor_id: string;
    checked_at: Date;
  }>(
    `
      SELECT monitor_id, MAX(checked_at) AS checked_at
      FROM monitor_checks
      GROUP BY monitor_id
    `
  );

  return new Map(
    result.rows.map((row) => [row.monitor_id, row.checked_at.getTime()])
  );
}

export async function getResponseTimeHistory(
  monitorId: string,
  period: "24h" | "7d" | "30d"
) {
  if (period === "24h") {
    const result = await pool.query(
      `
        SELECT
          to_timestamp(
            floor(extract(epoch from checked_at) / 300) * 300
          ) AS bucket,

          ROUND(AVG(response_time_ms))::INTEGER
            AS average_response_time_ms,

          COUNT(*)::INTEGER AS total_checks,

          COUNT(*) FILTER (
            WHERE status = 'DOWN'
          )::INTEGER AS down_checks

        FROM monitor_checks

        WHERE monitor_id = $1
          AND checked_at >= NOW() - INTERVAL '24 hours'

        GROUP BY bucket
        ORDER BY bucket ASC
      `,
      [monitorId]
    );

    return result.rows;
  }

  if (period === "7d") {
    const result = await pool.query(
      `
        SELECT
          date_trunc('hour', checked_at) AS bucket,

          ROUND(AVG(response_time_ms))::INTEGER
            AS average_response_time_ms,

          COUNT(*)::INTEGER AS total_checks,

          COUNT(*) FILTER (
            WHERE status = 'DOWN'
          )::INTEGER AS down_checks

        FROM monitor_checks

        WHERE monitor_id = $1
          AND checked_at >= NOW() - INTERVAL '7 days'

        GROUP BY bucket
        ORDER BY bucket ASC
      `,
      [monitorId]
    );

    return result.rows;
  }

  const result = await pool.query(
    `
      SELECT
        date_trunc('day', checked_at) AS bucket,

        ROUND(AVG(response_time_ms))::INTEGER
          AS average_response_time_ms,

        COUNT(*)::INTEGER AS total_checks,

        COUNT(*) FILTER (
          WHERE status = 'DOWN'
        )::INTEGER AS down_checks

      FROM monitor_checks

      WHERE monitor_id = $1
        AND checked_at >= NOW() - INTERVAL '30 days'

      GROUP BY bucket
      ORDER BY bucket ASC
    `,
    [monitorId]
  );

  return result.rows;
}
import pg from "pg";
const { Pool } = pg;
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];
function isLocalDatabase(connectionString) {
    try {
        return LOCAL_HOSTS.includes(new URL(connectionString ?? "").hostname);
    }
    catch {
        return false;
    }
}
function getSslConfig() {
    const mode = process.env.DATABASE_SSL;
    switch (mode) {
        case "disable":
            return false;
        case "no-verify":
            return { rejectUnauthorized: false };
        case "verify":
            return { rejectUnauthorized: true };
        case undefined:
        case "":
            return isLocalDatabase(process.env.DATABASE_URL)
                ? false
                : { rejectUnauthorized: false };
        default:
            throw new Error("DATABASE_SSL must be disable, no-verify, or verify");
    }
}
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: getSslConfig(),
    // Without limits, an unreachable database would block monitoring forever.
    connectionTimeoutMillis: 15000,
    query_timeout: 30000,
});
// Without a listener, an idle connection closed by the server would crash Node.
pool.on("error", (error) => {
    console.error("Idle database connection closed:", error.message);
});
export default pool;
//# sourceMappingURL=database.js.map
const heartbeatMs = 30_000;

console.log("InsightFlow Worker started");

const timer = setInterval(() => {
    console.log("InsightFlow Worker heartbeat at ", new Date().toISOString());
}, heartbeatMs);

function shutdown(signal: string): void {
    console.log(`received ${signal}, shutting down`);
    clearInterval(timer);
    process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));


import {defineConfig} from "vitest/config";

export default defineConfig({
    test:{
        environment: "node",
        env:{
            NODE_ENV: "test",
            PORT: "4001",
            DATABASE_URL: "postgresql://test:test@localhost:5433/test",
            REDIS_URL: "redis://localhost:6378",
            JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123",
        },
    },
});


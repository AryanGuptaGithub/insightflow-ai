import {defineConfig} from "vitest/config";
import path from "node:path";

try{
    process.loadEnvFile(path.resolve(__dirname, "../../.env"));
} catch {
    // no .env (e.g. CI): relay on real environment variables
}

export default defineConfig({
    test:{
        environment: "node",
        fileParallelism: false,
        env:{
            NODE_ENV: "test",
            PORT: "4001",
            DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgresql://test:test@localhost:5433/test",
            REDIS_URL: "redis://localhost:6378",
            JWT_ACCESS_SECRET: "test-secret-test-secret-test-secret-123",
            S3_BUCKET: "test-bucket",
            S3_ACCESS_KEY: "test",
            S3_SECRET_KEY: "test-secret",
        },
    },
});


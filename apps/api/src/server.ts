import express from "express";
import cors from "cors";
import helmet from "helmet";

import type { ApiSuccess } from "@insightflow/shared";

import {env} from "./config/env";

const app = express();
const port = 4000;

app.use(helmet());
app.use(cors());
app.use(express.json());

// app.get("/api/v1/health", (_req, res) => {
//     res.json({
//         success: true,
//         message: "InsightFlow API is running...",
//         data: {status: "ok", timestamp: new Date().toISOString()},
//     });
// });


app.get("/api/v1/health", (_req, res) => {
    const body: ApiSuccess<{ status: string; timestamp: string }> = {
        success: true,
        message: "InsightFlow API is running...",
        data: { status: "ok", timestamp: new Date().toISOString() },
    };
    res.json(body);
})


app.listen(env.PORT, () => {
    console.log(`API listening at http://localhost:${env.PORT} (${env.NODE_ENV})`);
});






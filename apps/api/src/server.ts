import express from "express";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import {logger} from "./config/logger";
import type { ApiSuccess } from "@insightflow/shared";


import {env} from "./config/env";

const app = express();
const port = 4000;

app.use(helmet());
app.use(cors());
app.use(express.json());
app.use(
    pinoHttp(
    {
        logger, 
        serializers:{
            req: (req) => ({id: req.id, method: req.method, url: req.url}),
            res: (res) => ({ statusCode: res.statusCode }),
        },
    }),
);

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
    logger.info({port: env.PORT, nodeEnv: env.NODE_ENV}, "API listening");
});






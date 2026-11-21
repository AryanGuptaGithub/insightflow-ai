import express from "express";
import cors from "cors";
import helmet from "helmet";
import pinoHttp from "pino-http";
import type { ApiSuccess } from "@insightflow/shared";
import {logger} from "./config/logger";
import { errorHandler, notFoundHandler } from "./middleware/error-handler";
import { timeStamp } from "console";
import cookieParser from "cookie-parser";
import { organizationsRouter } from "./modules/organizations/organizations.routes";


import {authRouter} from "./modules/auth/auth.routes";


export const app = express();


app.use(helmet());
app.use(cors());
app.use(express.json());

app.use(
    pinoHttp({
        serializers:{
            req: (req) => ({ id: req.id, method: req.method, url: req.url }),
            res: (res) => ({ statusCode: res.statusCode }),
        },
    }),
);

app.use(cookieParser());

app.use("/api/v1/auth", authRouter);
app.use("/api/v1/organizations", organizationsRouter);


app.get("/api/v1/health", (_req, res) => {
   const body: ApiSuccess<{ status: string; timestamp: string }> = {
        success: true,
        message: "InsightFlow API is running",
        data: {status: "ok", timestamp: new Date().toISOString() },
    };
    res.json(body);
});

app.use(notFoundHandler);
app.use(errorHandler);



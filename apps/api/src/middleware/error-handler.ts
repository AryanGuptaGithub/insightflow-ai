import type { NextFunction, Request, Response} from "express";
import type {ApiError} from "@insightflow/shared";
import {logger} from "../config/logger";
import {AppError} from "../utils/errors";
import { MulterError } from "multer";


export function notFoundHandler(req: Request, _res: Response, next: NextFunction): void {
    next(new AppError(404, "NOT_FOUND", `Route ${req.method} ${req.path} not found`));
}


export function errorHandler(
    err: unknown,
    _req: Request,
    res: Response,
    _next: NextFunction,
): void {

    if(err instanceof AppError){
        const body: ApiError = {
            success: false,
            message: err.message,
            error: {code: err.code},
        };
        res.status(err.statusCode).json(body);
        return;
    }

    if(err instanceof MulterError){
        const tooLarge = err.code === "LIMIT_FILE_SIZE";
        const body: ApiError = {
            success: false,
            message: tooLarge ? "File exceeds the 5 MB limit" : "Invalid upload",
            error: { code: tooLarge ? "FILE_TOO_LARGE" : "INVALID_UPLOAD" },
        };
        res.status(tooLarge ? 413 : 422).json(body);
        return;
    }

    console.error("UNHANDLED: ", err);
    logger.error({err}, "Unhandled error");
    const body: ApiError = {
        success: false,
        message: "Internal server error",
        error: {code: "INTERNAL_ERROR"},
    };
    res.status(500).json(body);
}




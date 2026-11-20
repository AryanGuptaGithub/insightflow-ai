import type { Request, Response } from "express";
import type { ApiSuccess } from "@insightflow/shared";
import { authService } from "./auth.service";


export const authController = {
    
    async register(req: Request, res: Response): Promise<void> {
        const result = await authService.register(req.body);
        const body: ApiSuccess<typeof result> = {
            success: true,
            message: "Account created successfully",
            data: result,
        };
        res.status(201).json(body);
    },

    async login(req: Request, res: Response): Promise<void> {
        const result = await authService.login(req.body);
        const body: ApiSuccess<typeof result> = {
            success: true,
            message: "Logged in successfully",
            data: result,
        };
        res.status(201).json(body);
    },




}


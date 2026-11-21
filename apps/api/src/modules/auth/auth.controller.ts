import type { Request, Response } from "express";
import type { ApiSuccess } from "@insightflow/shared";
import { authService } from "./auth.service";
import { env } from "../../config/env";


const REFRESH_COOKIE = "refresh_token";


const setRefreshCookie = (res: Response, token: string): void => {
    res.cookie(REFRESH_COOKIE, token, {
        httpOnly: true,
        secure: env.NODE_ENV === "production",
        sameSite: "strict",
        path: "/api/v1/auth",
        maxAge: env.REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000,
    });
};





export const authController = {
    
    async register(req: Request, res: Response): Promise<void> {
        const {refreshToken, ...result} = await authService.register(req.body);
        setRefreshCookie(res, refreshToken);
        const body: ApiSuccess<typeof result> = {
            success: true,
            message: "Account created successfully",
            data: result,
        };
        res.status(201).json(body);
    },


    async login(req: Request, res: Response): Promise<void> {
        const {refreshToken , ...result} = await authService.login(req.body);
        setRefreshCookie(res, refreshToken);
        const body: ApiSuccess<typeof result> = {
            success: true,
            message: "Logged in successfully",
            data: result,
        };
        res.status(200).json(body);
    },



    async refresh(req: Request, res: Response): Promise<void> {
        const {accessToken, refreshToken} = await authService.refresh(req.cookies?.[REFRESH_COOKIE]);
        setRefreshCookie(res, refreshToken);
        const body: ApiSuccess<{ accessToken: string }> = {
            success: true,
            message: "Token refreshed",
            data: { accessToken },
        };
        res.status(200).json(body);
    },


    async logout(req: Request, res: Response): Promise<void>{
        await authService.logout(req.cookies?.[REFRESH_COOKIE]);
        res.clearCookie(REFRESH_COOKIE, { path: "/api/v1/auth"});
        res.status(200).json({ success: true, message: "Logged out", data: null});
    },

    async me(req: Request, res: Response): Promise<void> {
        const user = await authService.me(req.userId!);
        res.status(200).json({ success: true, message: "Current user", data: user});
    },


}


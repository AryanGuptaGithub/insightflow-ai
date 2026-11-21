import type { NextFunction, Request, Response} from "express";
import { unauthorized } from "../utils/errors";
import { verifyAccessToken } from "../utils/jwt";

export async function authenticate(req: Request, _res: Response, next: NextFunction): Promise <void> {
    const header = req.headers.authorization;
    if(!header?.startsWith("Bearer ")){
        next(unauthorized("Missing access token"));
        return;
    }
    try{
        req.userId = await verifyAccessToken(header.slice("Bearer ".length));
        next();
    }catch{
        next(unauthorized("Invalid or expired access token"));
    }

}


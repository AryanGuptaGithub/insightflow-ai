import type { NextFunction, Request, Response} from "express";
import { forbidden } from "../utils/errors";


type Role = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER";


export const requireRole = (...allowed: Role[]) => (req: Request, _res: Response, next: NextFunction): void => {
    if(!req.memberRole || !allowed.includes(req.memberRole)){
        next(forbidden());
        return;
    }
    next();
};


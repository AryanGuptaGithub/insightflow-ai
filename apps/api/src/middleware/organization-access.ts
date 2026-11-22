import type { NextFunction, Request, Response } from "express";
import { notFound } from "../utils/errors";
import { organizationsRepository } from "../modules/organizations/organizations.repository";


const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


export async function requireMembership(req: Request, _res: Response, next: NextFunction): Promise<void>{
    const id = String(req.params["id"]);
    if(!UUID.test(id)){
        next(notFound("Organization not found"));
        return;
    }
    const membership = await organizationsRepository.findMembership(req.userId!, id);
    if(!membership){
        next(notFound("Organization not found"));
        return;
    }
    req.organizationId = id;
    req.memberRole = membership.role;
    next();
}

import type { Request, Response } from "express";
import { organizationsService } from "./organizations.service";


export const organizationsController = {
    async create(req: Request, res: Response): Promise<void> {
        const data = await organizationsService.create(req.userId!, req.body.name);
        res.status(201).json({ success: true, message: "Organization created", data });
    },

    async list(req: Request, res: Response): Promise<void> {
        const data = await organizationsService.list(req.userId!);
        res.status(200).json({ success: true, message: "Organizations retrieved", data});
    },

    async get(req: Request, res: Response): Promise<void>{
         const org = await organizationsService.get(req.organizationId!, req.memberRole!);
        res.status(200).json({ success: true, message: "Organization retrived", data: org });
    },
};


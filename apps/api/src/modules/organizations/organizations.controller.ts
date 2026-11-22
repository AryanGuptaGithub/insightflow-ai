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

    async listMembers(req: Request, res: Response): Promise<void> {
        const data = await organizationsService.listMembers(req.organizationId!);
        res.status(200).json({ success: true, message: "Members retrived", data });
    },

    async addMember(req: Request, res: Response): Promise<void> {
        const data = await organizationsService.addMember(req.organizationId!, req.memberRole!, req.body);
        res.status(201).json({ success: true, message: "Member added", data });
    },

    async changeRole(req: Request, res: Response): Promise<void> {
        const data = await organizationsService.changeRole(
            req.organizationId!,
            req.memberRole!,
            String(req.params["userId"]),
            req.body.role,
        );
        res.status(200).json({ success: true, message: "Role updated", data });
    },

    async removeMember(req: Request, res: Response): Promise<void> {
        await organizationsService.removeMember(
            req.organizationId!,
            req.userId!,
            req.memberRole!,
            String(req.params["userId"]),
        );
        res.status(200).json({ success: true, message: "Member removed", data: null });
    },


};


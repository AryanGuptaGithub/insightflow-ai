import type { Request, Response } from "express";
import { workspacesService } from "./workspaces.service";

export const workspacesController = {
    async create(req: Request, res: Response): Promise<void> {
        const data = await workspacesService.create(req.organizationId!, req.body);
        res.status(201).json({ success: true, message: "Workspace created", data });
    },

    async list(req: Request, res: Response): Promise<void> {
        const data = await workspacesService.list(req.organizationId!);
        res.status(200).json({ success: true, message: "Workspaces retrived", data });
    },

    async get(req: Request, res: Response): Promise<void> {
        const data = await workspacesService.get(String(req.params["workspaceId"]), req.organizationId! );
        res.status(200).json({ success: true, message: "Workspace updated", data});
    },

    async update(req: Request, res: Response): Promise<void> {
        const data = await workspacesService.update(String(req.params["workspaceId"]), req.organizationId!, req.body);
        res.status(200).json({ success: true, message: "Workspace updated", data });
    },

    async remove(req: Request, res: Response): Promise<void>{
        await workspacesService.remove(String(req.params["workspaceId"]), req.organizationId!);
        res.status(200).json({ success: true, message: "Workspace deleted", data: null });
    },

};


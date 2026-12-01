import type { Request, Response } from "express";
import { AppError } from "../../utils/errors";
import { workspacesService } from "../workspaces/workspaces.service";
import { ingestionService } from "./ingestion.service";


export const ingestionController = {
    async preview(req: Request, res: Response): Promise<void> {
        await workspacesService.get(String(req.params["workspaceId"]), req.organizationId!);
        if(!req.file) throw new AppError(422, "NO_FILE", "A CSV file is required in the 'file' field");
        const data = ingestionService.preview(req.file.buffer);
        res.status(200).json({ success: true, message: "Preview generated", data });
    },

    async upload(req: Request, res: Response): Promise<void> {
        await workspacesService.get(String(req.params["workspaceId"]), req.organizationId!);
        if(!req.file) throw new AppError(422, "NO_FILE", "A CSV file is required in the 'file field");
        const data = await ingestionService.upload({
            workspaceId: String(req.params["workspaceId"]),
            userId: req.userId!,
            fileName: req.file.originalname,
            buffer: req.file.buffer,
            mappingRaw: req.body?.mapping,
        });
        res.status(202).json({ success: true, message: "Upload accepted", data });
    },

      async list(req: Request, res: Response): Promise<void> {
    await workspacesService.get(String(req.params["workspaceId"]), req.organizationId!);
    const page = Math.max(1, Number(req.query["page"]) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query["limit"]) || 20));
    const { rows, meta } = await ingestionService.list(String(req.params["workspaceId"]), page, limit);
    res.status(200).json({ success: true, message: "Ingestion jobs retrieved", data: rows, meta });
  },

  async get(req: Request, res: Response): Promise<void> {
    await workspacesService.get(String(req.params["workspaceId"]), req.organizationId!);
    const data = await ingestionService.get(String(req.params["jobId"]), String(req.params["workspaceId"]));
    res.status(200).json({ success: true, message: "Ingestion job retrieved", data });
  },

  async retry(req: Request, res: Response): Promise<void> {
    await workspacesService.get(String(req.params["workspaceId"]), req.organizationId!);
    const data = await ingestionService.retry(String(req.params["jobId"]), String(req.params["workspaceId"]));
    res.status(202).json({ success: true, message: "Retry queued", data });
  },

};

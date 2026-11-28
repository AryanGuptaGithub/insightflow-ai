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
};

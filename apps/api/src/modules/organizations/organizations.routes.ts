import { Router } from "express";
import { createOrganizationSchema } from "@insightflow/shared";
import { authenticate } from "../../middleware/authenticate";
import { validateBody } from "../../middleware/validate";
import { organizationsController } from "./organizations.controller";
import { requireMembership } from "../../middleware/organization-access";



export const organizationsRouter = Router();

organizationsRouter.use(authenticate);

organizationsRouter.post("/", validateBody(createOrganizationSchema), organizationsController.create );

organizationsRouter.get("/", organizationsController.list);

organizationsRouter.get("/:id", requireMembership, organizationsController.get);

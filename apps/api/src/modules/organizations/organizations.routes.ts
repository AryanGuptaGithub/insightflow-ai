import { Router } from "express";
import { createOrganizationSchema, addMemberSchema, updateMemberRoleSchema } from "@insightflow/shared";
import { authenticate } from "../../middleware/authenticate";
import { validateBody } from "../../middleware/validate";
import { organizationsController } from "./organizations.controller";
import { requireMembership } from "../../middleware/organization-access";
import { requireRole } from "../../middleware/require-role";

// Workspaces Routes 
import { workspaceSchema } from "@insightflow/shared";
import { workspacesController } from "../workspaces/workspaces.controller";

// ingestion 
import { csvUpload } from "../../middleware/upload";
import { ingestionController } from "../ingestion/ingestion.controller";


export const organizationsRouter = Router();

organizationsRouter.use(authenticate);

organizationsRouter.post("/", validateBody(createOrganizationSchema), organizationsController.create );

organizationsRouter.get("/", organizationsController.list);

organizationsRouter.get("/:id", requireMembership, organizationsController.get);

organizationsRouter.get("/:id/members", requireMembership, organizationsController.listMembers);

organizationsRouter.post("/:id/members", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(addMemberSchema), organizationsController.addMember);

organizationsRouter.patch("/:id/members/:userId", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(updateMemberRoleSchema), organizationsController.changeRole);

organizationsRouter.delete("/:id/members/:userId", requireMembership, organizationsController.removeMember);


// Workspaces Routes 

organizationsRouter.get("/:id/workspaces", requireMembership, workspacesController.list);

organizationsRouter.post("/:id/workspaces", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(workspaceSchema), workspacesController.create);

organizationsRouter.get("/:id/workspaces/:workspaceId", requireMembership, workspacesController.get);

organizationsRouter.patch("/:id/workspaces/:workspaceId", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(workspaceSchema.partial()), workspacesController.update);

organizationsRouter.delete("/:id/workspaces/:workspaceId", requireMembership, requireRole("OWNER"), workspacesController.remove)


// ingestions 

organizationsRouter.post("/:id/workspaces/:workspaceId/ingestion/preview", requireMembership, requireRole("OWNER", "ADMIN", "MEMBER"), csvUpload, ingestionController.preview);

organizationsRouter.post("/:id/workspaces/:workspaceId/ingestion/upload", requireMembership, requireRole("OWNER", "ADMIN", "MEMBER"), csvUpload, ingestionController.upload, );



const ing = "/:id/workspaces/:workspaceId/ingestion";

organizationsRouter.get(ing, requireMembership, ingestionController.list);

organizationsRouter.get(`${ing}/:jobId`, requireMembership, ingestionController.get);

organizationsRouter.post(`${ing}/:jobId/retry`, requireMembership, requireRole("OWNER", "ADMIN", "MEMBER"), ingestionController.retry);
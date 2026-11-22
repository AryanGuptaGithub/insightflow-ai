import { Router } from "express";
import { createOrganizationSchema, addMemberSchema, updateMemberRoleSchema } from "@insightflow/shared";
import { authenticate } from "../../middleware/authenticate";
import { validateBody } from "../../middleware/validate";
import { organizationsController } from "./organizations.controller";
import { requireMembership } from "../../middleware/organization-access";
import { requireRole } from "../../middleware/require-role";


export const organizationsRouter = Router();

organizationsRouter.use(authenticate);

organizationsRouter.post("/", validateBody(createOrganizationSchema), organizationsController.create );

organizationsRouter.get("/", organizationsController.list);

organizationsRouter.get("/:id", requireMembership, organizationsController.get);

organizationsRouter.get("/:id/members", requireMembership, organizationsController.listMembers);

organizationsRouter.post("/:id/members", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(addMemberSchema), organizationsController.addMember);

organizationsRouter.patch("/:id/members/:userId", requireMembership, requireRole("OWNER", "ADMIN"), validateBody(updateMemberRoleSchema), organizationsController.changeRole);

organizationsRouter.delete("/:id/members/:userId", requireMembership, organizationsController.removeMember);

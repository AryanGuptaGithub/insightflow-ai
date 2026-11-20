import { Router } from "express";
import { loginSchema, registerSchema } from "@insightflow/shared";
import { validateBody } from "../../middleware/validate";
import { authController } from "./auth.controller";


export const authRouter = Router();

authRouter.post("/register", validateBody(registerSchema), authController.register);

authRouter.post("/login", validateBody(loginSchema), authController.login);

authRouter.post("/refresh", authController.refresh);

authRouter.post("/logout", authController.logout);

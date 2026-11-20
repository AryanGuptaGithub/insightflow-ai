

import type { LoginInput, RegisterInput } from "@insightflow/shared";
import { AppError, unauthorized } from "../../utils/errors";
import { hashPassword, verifyPassword } from "../../utils/password";
import { signAccessToken } from "../../utils/jwt";
import { authRepository } from "./auth.repository";


const toPublicUser =  (u: { id: string; name: string; email: string }) => ({
    id: u.id,
    name: u.name,
    email: u.email,
});

export const authService = {
    
    async register(input: RegisterInput){
        const existing = await authRepository.findUserByEmail(input.email);
        if(existing){
            throw new AppError(409, "EMAIL_TAKEN", "An account with this email already exists");
        }
        const passwordHash = await hashPassword(input.password);
        const user = await authRepository.createUser({
            name: input.name,
            email: input.email,
            passwordHash,
        });
        const accessToken = await signAccessToken(user.id);
        return { user: toPublicUser(user), accessToken };
    },
    

    async login(input: LoginInput) {
        const user = await authRepository.findUserByEmail(input.email);
        // Same error for unknown email and wrong password, so attackers can't enumerate accounts.
        if(!user || !(await verifyPassword(user.passwordHash, input.password))){
            throw unauthorized("Invalid email or password");
        }
        const accessToken = await signAccessToken(user.id);
        return { user: toPublicUser(user), accessToken };
    },
};


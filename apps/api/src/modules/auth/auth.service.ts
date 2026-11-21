

import type { LoginInput, RegisterInput } from "@insightflow/shared";
import { AppError, unauthorized } from "../../utils/errors";
import { hashPassword, verifyPassword } from "../../utils/password";
import { signAccessToken } from "../../utils/jwt";
import { authRepository } from "./auth.repository";
import { randomUUID } from "node:crypto";
import { env } from "../../config/env";
import { generateRefreshToken, hashRefreshToken } from "../../utils/refresh-token";


const toPublicUser =  (u: { id: string; name: string; email: string }) => ({
    id: u.id,
    name: u.name,
    email: u.email,
});

 async function issueRefreshToken(userId: string, familyId: string): Promise<string> {
        const token = generateRefreshToken();
        await authRepository.createRefreshToken({
            userId,
            familyId,
            tokenHash: hashRefreshToken(token),
            expiresAt: new Date(Date.now() + env.REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000),
        });
        return token;
    }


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
        const refreshToken = await issueRefreshToken(user.id, randomUUID());
        return { user: toPublicUser(user), accessToken, refreshToken };
    },
    

    async login(input: LoginInput) {
        const user = await authRepository.findUserByEmail(input.email);
        // Same error for unknown email and wrong password, so attackers can't enumerate accounts.
        if(!user || !(await verifyPassword(user.passwordHash, input.password))){
            throw unauthorized("Invalid email or password");
        }
        const accessToken = await signAccessToken(user.id);
        const refreshToken = await issueRefreshToken(user.id, randomUUID());
        return { user: toPublicUser(user), accessToken, refreshToken };
    },
   

    async refresh(rawToken: string | undefined){
        if(!rawToken) throw unauthorized("Missing refresh token");
        const stored = await authRepository.findRefreshTokenByHash(hashRefreshToken(rawToken));
        if(!stored) throw unauthorized("Invalid refresh token");

        if(stored.revokedAt){
        // Reuse of a rotated token: assume theft, kill the whole session family.
            await authRepository.revokeFamily(stored.familyId);
            throw unauthorized("Refresh token reuse detected");
        }

        if(stored.expiresAt < new Date()) throw unauthorized("Refresh token expired");

        await authRepository.revokeToken(stored.id);
        const refreshToken = await issueRefreshToken(stored.userId, stored.familyId);
        const accessToken = await signAccessToken(stored.userId);
        return { accessToken, refreshToken };
    },

    async logout(rawToken: string | undefined) {
        if(!rawToken) return;
        const stored = await authRepository.findRefreshTokenByHash(hashRefreshToken(rawToken));
        if (stored) await authRepository.revokeFamily(stored.familyId);
    },

    async me(userId: string){
        const user = await authRepository.findUserById(userId);
        if(!user) throw unauthorized("User no longer exists");
        return toPublicUser(user);
    }

    

};


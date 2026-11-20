
import { prisma } from "@insightflow/database";

export const authRepository = {

    findUserByEmail: (email: string) => prisma.user.findUnique({ where: { email } }),

    findUserById: (id: string) =>  prisma.user.findUnique({ where: { id } }),

    createUser: (data: { name: string; email: string; passwordHash: string }) => prisma.user.create({ data }),

    createRefreshToken: (data: { userId: string; familyId: string; tokenHash: string; expiresAt: Date }) => prisma.refreshToken.create({ data }),

    findRefreshTokenByHash: (tokenHash: string) => prisma.refreshToken.findUnique({ where: { tokenHash }}),

    revokeToken: (id: string) => prisma.refreshToken.update({ where: { id }, data: { revokedAt: new Date() } }),

    revokeFamily: (familyId: string) => prisma.refreshToken.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date()} }),

};





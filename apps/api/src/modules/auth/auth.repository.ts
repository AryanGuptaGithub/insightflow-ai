
import { prisma } from "@insightflow/database";

export const authRepository = {

    findUserByEmail: (email: string) => prisma.user.findUnique({ where: { email } }),

    findUserById: (id: string) =>  prisma.user.findUnique({ where: { id } }),

    createUser: (data: { name: string; email: string; passwordHash: string }) => prisma.user.create({ data }),

};





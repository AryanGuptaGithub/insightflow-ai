
import { prisma } from "@insightflow/database";


export const workspacesRepository = {
    create: (data: { organizationId: string; name: string; description?: string }) => 
        prisma.workspace.create({ data }),

    listByOrg: (organizationId: string) => 
        prisma.workspace.findMany({ where: { organizationId }, orderBy: { createdAt: "asc" }}),

    findInOrg: (id: string, organizationId: string ) => 
        prisma.workspace.findFirst({ where: { id, organizationId } }),

    update: (id: string, data: { name?: string; description?: string }) => 
        prisma.workspace.update({ where: { id }, data }),

    delete: (id: string) =>  prisma.workspace.delete({ where: { id } }),
}


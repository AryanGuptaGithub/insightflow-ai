
import { prisma } from "@insightflow/database";

export const ingestionRepository = {
  list: (workspaceId: string, skip: number, take: number ) => 
    prisma.$transaction([
      prisma.ingestionJob.findMany({
        where: { workspaceId },
        orderBy: { createdAt: "desc" },
        skip,
        take,
      }),
      prisma.ingestionJob.count({ where: { workspaceId } }),
    ]),

    findInWorkspace : (id: string, workspaceId: string) => 
      prisma.ingestionJob.findFirst({ where: { id, workspaceId } }),
    
    reset: (id: string) => 
      prisma.ingestionJob.update({
        where: { id },
        data: { status: "PENDING", completedAt: null }, 
      }),
};




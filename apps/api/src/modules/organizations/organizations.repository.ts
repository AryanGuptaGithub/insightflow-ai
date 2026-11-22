import { prisma } from "@insightflow/database";

export const organizationsRepository = {

    createWithOwner: (data: { name: string; slug: string; userId: string }) => 
        prisma.organization.create({
            data:{
                name: data.name,
                slug: data.slug,
                members: { create: { userId: data.userId, role: "OWNER" } },
            },
        }),

    
    findSlug: (slug: string) => prisma.organization.findUnique({ where: { slug } }),

    listForUser: (userId: string) => 
        prisma.organizationMember.findMany({
            where: { userId },
            include: { organization: true },
            orderBy: { createdAt: "asc" }, 
        }),


    findMembership: (userId: string, organizationId: string) => 
        prisma.organizationMember.findUnique({
            where: { userId_organizationId: { userId, organizationId }},
        }),
    
    findById: (id: string) =>
        prisma.organization.findUnique({ where: { id } }),
};



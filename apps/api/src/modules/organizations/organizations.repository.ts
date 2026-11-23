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

    
    listMembers: (organizationId: string) =>
    prisma.organizationMember.findMany({
      where: { organizationId },
      include: { user: { select: { id: true, name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),

    
    findUserByEmail: (email: string) => 
        prisma.user.findUnique({ where: { email }}),


    addMember: (data: { organizationId: string; userId: string; role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER" }) => 
        prisma.organizationMember.create({ data }),


    updateMemberRole: (organizationId: string, userId: string, role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER" ) => 
        prisma.organizationMember.update({
            where: { userId_organizationId: { userId, organizationId }},
            data: { role },
        }),
    

    removeMember: (organizationId: string, userId: string) => 
        prisma.organizationMember.delete({
            where: { userId_organizationId: { userId, organizationId } }, 
        }),
    
    
    countOwners: (organizationId: string) => 
        prisma.organizationMember.count({ where: { organizationId, role: "OWNER" } }),
 

};



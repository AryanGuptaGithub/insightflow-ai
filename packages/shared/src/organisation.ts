import { z } from "zod";

export const createOrganizationSchema = z.object({
    name: z.string().trim().min(2).max(100),
});

export const addMemberSchema = z.object({
    email: z.string().trim().toLowerCase().pipe(z.email()),
    role: z.enum(["OWNER","ADMIN", "MEMBER", "VIWER"]),
});

export const updateMemberRoleSchema = z.object({
    role: z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]),
})


export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;


import { z } from "zod";

export const createOrganizationSchema = z.object({
    name: z.string().trim().min(2).max(100),
});

export const addMemberSchema = z.object({
    email: z.string().trim().toLowerCase().pipe(z.email()),
        role: z.enum(["ADMIN", "MEMBER", "VIEWER"]),
});

export const updateMemberRoleSchema = z.object({
    role: z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]),
})


export const workspaceSchema = z.object({
    name: z.string().trim().min(2).max(100),
    description: z.string().trim().max(500).optional(),
});


export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;
export type AddMemberInput = z.infer<typeof addMemberSchema>;
export type WorkspaceInput = z.infer<typeof workspaceSchema>;




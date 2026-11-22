
import {  randomBytes } from "node:crypto";
import { organizationsRepository } from "./organizations.repository";
import { AppError, forbidden, notFound } from "../../utils/errors";


const slugify = (name: string): string => 
    name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40)


async function uniqueSlug(name: string): Promise<string>{
    const base = slugify(name);
    if(!(await organizationsRepository.findSlug(base))) return base;
    return `${base}-${randomBytes(3).toString("hex")}`;
}


export const organizationsService = {
    async create(userId: string, name: string){
        const slug = await uniqueSlug(name);
        const org = await organizationsRepository.createWithOwner({ name, slug, userId });
        return { id: org.id, name: org.name, slug: org.slug, role: "OWNER" as const};
    },

    async list(userId: string) {
        const memberships = await organizationsRepository.listForUser(userId);
        return memberships.map((m) => ({
            id: m.organization.id,
            name: m.organization.name,
            slug: m.organization.slug,
            role: m.role,
        }));
    },

    async get(id: string, role: string){
        const org = await organizationsRepository.findById(id);
        if(!org) throw notFound("Organization not found");
        return { id: org.id, name: org.name, slug: org.slug, role};
    },

    async listMembers(organizationId: string){
        const rows = await organizationsRepository.listMembers(organizationId);
        return rows.map((m) => ({ userId: m.user.id, name: m.user.name, email: m.user.email, role: m.role }));
    },

    async addMember(
    organizationId: string,
    actorRole: string,
    input: { email: string; role: "ADMIN" | "MEMBER" | "VIEWER" },
  ) {
    const user = await organizationsRepository.findUserByEmail(input.email);
    if (!user) throw notFound("No user with that email");
    const existing = await organizationsRepository.findMembership(user.id, organizationId);
    if (existing) throw new AppError(409, "ALREADY_MEMBER", "User is already a member");
    const m = await organizationsRepository.addMember({ organizationId, userId: user.id, role: input.role });
    return { userId: user.id, email: user.email, role: m.role };
  },


    async changeRole(
        organizationId: string,
        actorRole: string,
        targetUserId: string,
        role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER",
    ) {
        const target = await organizationsRepository.findMembership(targetUserId, organizationId);
        if(!target) throw notFound("Member not found");
        if((target.role === "OWNER" || role === "OWNER") && actorRole !== "OWNER"){
            throw forbidden("Only an owner can change owner roles");
        }
        if(target.role === "OWNER" && role !== "OWNER"){
            if((await organizationsRepository.countOwners(organizationId)) <= 1){
                throw new AppError(409, "LAST OWNER", "An organization must keep at least one owner");
            }
        }
        const m = await organizationsRepository.updateMemberRole(organizationId, targetUserId, role);
        return { userId: targetUserId, role: m.role};
    },

    async removeMember(organizationId: string, actorId: string, actorRole: string, targetUserId: string) {
        const target = await organizationsRepository.findMembership(targetUserId, organizationId);
        if(!target) throw notFound("Member not found");
        const isSelf = actorId === targetUserId;
        if(!isSelf && actorRole !== "OWNER" && actorRole !== "ADMIN")  throw forbidden();
        if(target.role === "OWNER"){
            if(!isSelf && actorRole !== "OWNER") throw forbidden("Only an owner can remove an owner");
            if((await organizationsRepository.countOwners(organizationId)) <= 1){
                throw new AppError(409, "LAST OWNER", "AN organization must keep at least one owner");
            }
        }
        await organizationsRepository.removeMember(organizationId, targetUserId);
    },
    


};



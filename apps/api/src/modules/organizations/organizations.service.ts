
import {  randomBytes } from "node:crypto";
import { organizationsRepository } from "./organizations.repository";
import { notFound } from "../../utils/errors";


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
    }

};



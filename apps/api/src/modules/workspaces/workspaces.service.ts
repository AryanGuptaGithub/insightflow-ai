import { notFound } from "../../utils/errors";
import { workspacesRepository } from "./workspaces.repository";


const toPublic = (w: { id: string; organizationId: string; name: string; description: string | null; createdAt: Date }) => ({
    id: w.id,
    organizationId: w.organizationId,
    name: w.name,
    description: w.description,
    createdAt: w.createdAt
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getOrThrow(id: string, organizationId: string) {
  if (!UUID.test(id)) throw notFound("Workspace not found");
  const w = await workspacesRepository.findInOrg(id, organizationId);
  if (!w) throw notFound("Workspace not found");
  return w;
}



export const workspacesService = {
    async create(organizationId: string, input: { name: string; description?: string }) {
        return toPublic( await workspacesRepository.create({ organizationId, ...input }) );
    },

    async list(organizationId: string) {
        const rows = await workspacesRepository.listByOrg(organizationId);
        return rows.map(toPublic);
    },

    async get(id: string, organizationId: string){
        return toPublic(await getOrThrow(id, organizationId));
    },

    async update(id: string, organizationId: string, input: { name?: string; description?: string }){
        await getOrThrow(id, organizationId);
        return toPublic(await workspacesRepository.update(id, input));
    },

    async remove(id: string, organizationId: string) {
        await getOrThrow(id, organizationId);
        return toPublic(await workspacesRepository.delete(id));
    },
};

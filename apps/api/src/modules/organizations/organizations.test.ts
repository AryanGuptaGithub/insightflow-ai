import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma } from "@insightflow/database";
import { app } from "../../app";


beforeEach(async () => {
    await prisma.organization.deleteMany();
    await prisma.refreshToken.deleteMany();
    await prisma.user.deleteMany();
});


afterAll(async () => {
    await prisma.$disconnect();
});


async function registerUser(email: string): Promise<string> {
    const res = await request(app).post("/api/v1/auth/register").send({ name: "User", email, password: "password123" });
    return res.body.data.accessToken as string;
}

describe("organizations", () => {
    it("requires authentication", async () => {
        const res = await request(app).get("/api/v1/organizations");
        expect(res.status).toBe(401);
    });

    it("creates an organization and makes the creator OWNER", async () => {
        const token = await registerUser("a@example.com");
        const res = await request(app)
        .post("/api/v1/organizations")
        .set("Authorization", `Bearer ${token}`)
        .send({ name: "Acme Inc" });

        expect(res.status).toBe(201);
        expect(res.body.data.role).toBe("OWNER");
        expect(res.body.data.slug).toBe("acme-inc");
    });

    it("lists only the caller's organizations", async () => {
        const a = await registerUser("a@example.com");
        const b = await registerUser("b@example.com");
        await request(app).post("/api/v1/organizations").set("Authorization", `Bearer ${a}`).send({ name: "Org A"});
        await request(app).post("/api/v1/organizations").set("Authorization", `Bearer ${b}`).send({ name: "Org B"});
        
        const res = await request(app).get("/api/v1/organizations").set("Authorization", `Bearer ${a}`);
        expect(res.body.data).toHaveLength(1);
        expect(res.body.data[0].name).toBe("Org A");
    });

    it("gives unique slugs to organizations with the same name", async () => {
        const a = await registerUser("a@example.com");
        const first = await request(app).post("/api/v1/organizations").set("Authorization", `Bearer ${a}`).send({ name: "Acme" });
        const second = await request(app).post("/api/v1/organizations").set("Authorization", `Bearer ${a}`).send({ name: "Acme" });
        expect(second.status).toBe(201);
        expect(second.body.data.slug).not.toBe(first.body.data.slug);
    });
});


describe("organization access", () => {
  it("lets a member read their organization", async () => {
    const a = await registerUser("a@example.com");
    const org = await request(app).post("/api/v1/organizations").set("Authorization", `Bearer ${a}`).send({ name: "Org A" });
    const res = await request(app).get(`/api/v1/organizations/${org.body.data.id}`).set("Authorization", `Bearer ${a}`);
    expect(res.status).toBe(200);
    expect(res.body.data.role).toBe("OWNER");
  });

  it("returns 404 for another tenant's organization", async () => {
    const a = await registerUser("a@example.com");
    const b = await registerUser("b@example.com");
    const org = await request(app).post("/api/v1/organizations").set("Authorization", `Bearer ${a}`).send({ name: "Org A" });
    const res = await request(app).get(`/api/v1/organizations/${org.body.data.id}`).set("Authorization", `Bearer ${b}`);
    expect(res.status).toBe(404);
  });

  it("returns the same 404 for a nonexistent id and a malformed id", async () => {
    const a = await registerUser("a@example.com");
    const missing = await request(app).get("/api/v1/organizations/00000000-0000-4000-8000-000000000000").set("Authorization", `Bearer ${a}`);
    const bad = await request(app).get("/api/v1/organizations/not-a-uuid").set("Authorization", `Bearer ${a}`);
    expect(missing.status).toBe(404);
    expect(bad.status).toBe(404);
    expect(missing.body.message).toBe(bad.body.message);
  });
});



import {afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma } from "@insightflow/database";
import { app } from "../../app";


const user = { name: "Test User", email: "test@example.com", password: "password123" }

beforeEach(async () => {
  await prisma.organization.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
});


afterAll(async () => {
    await prisma.$disconnect();
});


describe("POST /api/v1/auth/register", () => {
    
    it("creates an account and returns a token without the hash", async () => {
        const res = await request(app).post("/api/v1/auth/register").send(user);
        expect(res.status).toBe(201);
        expect(res.body.data.accessToken).toBeTruthy();
        expect(res.body.data.user.email).toBe(user.email);
        expect(JSON.stringify(res.body)).not.toContain("passwordHash");
    });

    it("rejects a duplicate email with 409", async () => {
        await request(app).post("/api/v1/auth/register").send(user);
        const res = await request(app).post("/api/v1/auth/register").send(user);
        expect(res.status).toBe(409);
        expect(res.body.error.code).toBe("EMAIL_TAKEN");
    });

    it("treats emails case-insensitively", async () => {
        await request(app).post("/api/v1/auth/register").send(user);
        const res = await request(app)
        .post("/api/v1/auth/register")
        .send({...user, email: "TEST@Example.com" });
        expect(res.body.error.code).toBe("EMAIL_TAKEN");
    });

    it("rejects a short password with 422", async () => {
        const res = await request(app)
        .post("/api/v1/auth/register")
        .send({...user, password: "short"});
        expect(res.status).toBe(422);
        expect(res.body.error.code).toBe("VALIDATION_ERROR");
    });
});


describe("POST /api/v1/auth/login", () => {
    
    it("logs in with correct credentials", async () => {
        await request(app).post("/api/v1/auth/register").send(user);
        const res = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: user.email, password: user.password });
        expect(res.status).toBe(200);
        expect(res.body.data.accessToken).toBeTruthy();
    });

    it("returns the same 401 for a wrong password and an unknown email", async () => {
        await request(app).post("/api/v1/auth/register").send(user);
        const wrong = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: user.email, password: "wrongpassword" });
        const unknown = await request(app)
        .post("/api/v1/auth/login")
        .send({ email: "nobody@example.com", password: "password123"});
        expect(wrong.status).toBe(401);
        expect(unknown.status).toBe(401);
        expect(wrong.body.message).toBe(unknown.body.message);
    });
});


const cookieOf = (res: request.Response): string => {
  const raw = res.headers["set-cookie"] as unknown as string[] | undefined;
  const c = raw?.find((x) => x.startsWith("refresh_token="));
  if (!c) throw new Error("no refresh cookie");
  return c.split(";")[0];
};

describe("refresh tokens", () => {
  it("sets an HttpOnly cookie and keeps the token out of the body", async () => {
    const res = await request(app).post("/api/v1/auth/register").send(user);
    const raw = res.headers["set-cookie"] as unknown as string[];
    expect(raw.join(";")).toContain("HttpOnly");
    expect(JSON.stringify(res.body)).not.toContain("refreshToken");
  });

  it("rotates the token on refresh", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send(user);
    const first = cookieOf(reg);
    const res = await request(app).post("/api/v1/auth/refresh").set("Cookie", first);
    expect(res.status).toBe(200);
    expect(res.body.data.accessToken).toBeTruthy();
    expect(cookieOf(res)).not.toBe(first);
  });

  it("revokes the whole family when an old token is reused", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send(user);
    const first = cookieOf(reg);
    const rotated = await request(app).post("/api/v1/auth/refresh").set("Cookie", first);
    const second = cookieOf(rotated);

    const reuse = await request(app).post("/api/v1/auth/refresh").set("Cookie", first);
    expect(reuse.status).toBe(401);

    const afterTheft = await request(app).post("/api/v1/auth/refresh").set("Cookie", second);
    expect(afterTheft.status).toBe(401);
  });

  it("rejects a refresh without a cookie", async () => {
    const res = await request(app).post("/api/v1/auth/refresh");
    expect(res.status).toBe(401);
  });

  it("logout invalidates the refresh token", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send(user);
    const cookie = cookieOf(reg);
    const out = await request(app).post("/api/v1/auth/logout").set("Cookie", cookie);
    expect(out.status).toBe(200);
    const res = await request(app).post("/api/v1/auth/refresh").set("Cookie", cookie);
    expect(res.status).toBe(401);
  });
});



describe("GET /api/v1/auth/me", () => {
  it("returns the current user with a valid token", async () => {
    const reg = await request(app).post("/api/v1/auth/register").send(user);
    const res = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${reg.body.data.accessToken}`);
    expect(res.status).toBe(200);
    expect(res.body.data.email).toBe(user.email);
  });

  it("rejects a missing token", async () => {
    const res = await request(app).get("/api/v1/auth/me");
    expect(res.status).toBe(401);
  });

  it("reject a bad token", async () => {
    const res = await request(app).get("/api/v1/auth/me").set("Authorzation", "Bearer nope");
    expect(res.status).toBe(401);
  });

  it("reject a bad token", async () => {
    const res = await request(app).get("/api/v1/auth/me").set("Authorization", "Bearer nope");
    expect(res.status).toBe(401);
  })

})


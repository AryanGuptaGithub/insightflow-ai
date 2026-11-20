
import {afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma } from "@insightflow/database";
import { app } from "../../app";


const user = { name: "Test User", email: "test@example.com", password: "password123" }

beforeEach(async () => {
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




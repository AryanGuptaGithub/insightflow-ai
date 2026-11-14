import {describe, expect, it} from "vitest";
import request from "supertest";
import {app} from "./app";


describe("GET /api/v1/health", () => {
    it("returns a success response", async () => {
        const res = await request(app).get("/api/v1/health");

        expect(res.status).toBe(200);
        expect(res.body.success).toBe(true);
        expect(res.body.data.status).toBe("ok");
    });
});


describe("unknown routes", () => {
    it("returns the standard error shape with 404", async () => {
        const res = await request(app).get("/api/v1/nope");

        expect(res.status).toBe(404);
        expect(res.body).toEqual({
            success:false,
            message: "Route GET /api/v1/nope not found",
            error: {code: "NOT_FOUND"},
        });
    });
});





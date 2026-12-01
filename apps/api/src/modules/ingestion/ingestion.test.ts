import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { prisma } from "@insightflow/database";
import { app } from "../../app";
import { vi } from "vitest";

beforeEach(async () => {
  await prisma.organization.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
});

afterAll(async () => {
  await prisma.$disconnect();
});


vi.mock("../../storage/storage", () => ({
  storage: { put: vi.fn().mockResolvedValue(undefined), getText: vi.fn()},
}));

vi.mock("../../queues/ingestion.queue", () => ({
      ingestionQueue: { add: vi.fn().mockResolvedValue(undefined) },
      INGESTION_QUEUE: "ingestion", 
}));




const auth = (t: string) => ({ Authorization: `Bearer ${t}` });



async function registerUser(email: string): Promise<string> {
  const res = await request(app)
    .post("/api/v1/auth/register")
    .send({ name: "User", email, password: "password123" });
  return res.body.data.accessToken as string;
}

async function setup() {
  const token = await registerUser("a@example.com");
  const org = await request(app).post("/api/v1/organizations").set(auth(token)).send({ name: "Org A" });
  const orgId = org.body.data.id as string;
  const ws = await request(app)
    .post(`/api/v1/organizations/${orgId}/workspaces`)
    .set(auth(token))
    .send({ name: "Support" });
  return { token, orgId, wsId: ws.body.data.id as string };
}

const url = (orgId: string, wsId: string) =>
  `/api/v1/organizations/${orgId}/workspaces/${wsId}/ingestion/preview`;

const CSV = "external_id,customer_id,feedback,rating\nFB001,C1,Delivery was late,2\nFB002,C2,Great,5\n";

describe("CSV preview", () => {
  it("returns headers and sample rows", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app)
      .post(url(orgId, wsId))
      .set(auth(token))
      .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
    expect(res.status).toBe(200);
    expect(res.body.data.headers).toEqual(["external_id", "customer_id", "feedback", "rating"]);
    expect(res.body.data.sampleRows).toHaveLength(2);
  });

  it("rejects a non-CSV file with 422", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app)
      .post(url(orgId, wsId))
      .set(auth(token))
      .attach("file", Buffer.from("hello"), { filename: "notes.txt", contentType: "text/plain" });
    expect(res.status).toBe(422);
  });

  it("rejects a header-only CSV with 422", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app)
      .post(url(orgId, wsId))
      .set(auth(token))
      .attach("file", Buffer.from("a,b,c\n"), { filename: "h.csv", contentType: "text/csv" });
    expect(res.status).toBe(422);
  });

  it("rejects a request without a file with 422", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app).post(url(orgId, wsId)).set(auth(token));
    expect(res.status).toBe(422);
  });

  it("rejects files over 5 MB with 413", async () => {
    const { token, orgId, wsId } = await setup();
    const big = Buffer.alloc(5 * 1024 * 1024 + 10, "a");
    const res = await request(app)
      .post(url(orgId, wsId))
      .set(auth(token))
      .attach("file", big, { filename: "big.csv", contentType: "text/csv" });
    expect(res.status).toBe(413);
  });

  it("returns formula cells as plain text", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app)
      .post(url(orgId, wsId))
      .set(auth(token))
      .attach("file", Buffer.from("feedback\n=SUM(A1:A2)\n"), { filename: "f.csv", contentType: "text/csv" });
    expect(res.status).toBe(200);
    expect(res.body.data.sampleRows[0].feedback).toBe("=SUM(A1:A2)");
  });

  it("forbids a viewer (403)", async () => {
    const { token, orgId, wsId } = await setup();
    const viewer = await registerUser("v@example.com");
    await request(app)
      .post(`/api/v1/organizations/${orgId}/members`)
      .set(auth(token))
      .send({ email: "v@example.com", role: "VIEWER" });
    const res = await request(app)
      .post(url(orgId, wsId))
      .set(auth(viewer))
      .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
    expect(res.status).toBe(403);
  });

  it("returns 404 for another tenant's workspace", async () => {
    const { orgId, wsId } = await setup();
    const other = await registerUser("b@example.com");
    const otherOrg = await request(app).post("/api/v1/organizations").set(auth(other)).send({ name: "Org B" });
    const res = await request(app)
      .post(url(otherOrg.body.data.id as string, wsId))
      .set(auth(other))
      .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
    expect(res.status).toBe(404);
    expect(orgId).toBeTruthy();
  });
});




const upUrl = (orgId: string, wsId: string) =>
  `/api/v1/organizations/${orgId}/workspaces/${wsId}/ingestion/upload`;

describe("CSV upload", () => {
  it("accepts a valid upload and creates a pending job", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app)
      .post(upUrl(orgId, wsId))
      .set(auth(token))
      .field("mapping", JSON.stringify({ content: "feedback", externalId: "external_id" }))
      .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
    expect(res.status).toBe(202);
    expect(res.body.data.status).toBe("PENDING");
    const job = await prisma.ingestionJob.findUnique({ where: { id: res.body.data.jobId } });
    expect(job?.workspaceId).toBe(wsId);
  });

  it("rejects a mapping that names a missing column", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app)
      .post(upUrl(orgId, wsId))
      .set(auth(token))
      .field("mapping", JSON.stringify({ content: "nope" }))
      .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
    expect(res.status).toBe(422);
  });

  it("rejects a missing or invalid mapping", async () => {
    const { token, orgId, wsId } = await setup();
    const res = await request(app)
      .post(upUrl(orgId, wsId))
      .set(auth(token))
      .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
    expect(res.status).toBe(422);
  });

  it("returns 404 for another tenant's workspace", async () => {
    const { wsId } = await setup();
    const other = await registerUser("b@example.com");
    const otherOrg = await request(app).post("/api/v1/organizations").set(auth(other)).send({ name: "Org B" });
    const res = await request(app)
      .post(upUrl(otherOrg.body.data.id as string, wsId))
      .set(auth(other))
      .field("mapping", JSON.stringify({ content: "feedback" }))
      .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
    expect(res.status).toBe(404);
  });
});


const jobsUrl = (orgId: string, wsId: string) =>
  `/api/v1/organizations/${orgId}/workspaces/${wsId}/ingestion`;

async function uploadOne(token: string, orgId: string, wsId: string): Promise<string> {
  const res = await request(app)
    .post(upUrl(orgId, wsId))
    .set(auth(token))
    .field("mapping", JSON.stringify({ content: "feedback" }))
    .attach("file", Buffer.from(CSV), { filename: "data.csv", contentType: "text/csv" });
  expect(res.status).toBe(202);
  return res.body.data.jobId as string;
}

describe("ingestion jobs", () => {
  it("lists jobs newest first with pagination meta", async () => {
    const { token, orgId, wsId } = await setup();
    await uploadOne(token, orgId, wsId);
    const second = await uploadOne(token, orgId, wsId);
    const res = await request(app).get(`${jobsUrl(orgId, wsId)}?limit=1`).set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].id).toBe(second);
    expect(res.body.meta.total).toBe(2);
  });

  it("gets one job and hides internal fields", async () => {
    const { token, orgId, wsId } = await setup();
    const id = await uploadOne(token, orgId, wsId);
    const res = await request(app).get(`${jobsUrl(orgId, wsId)}/${id}`).set(auth(token));
    expect(res.status).toBe(200);
    expect(res.body.data.status).toBe("PENDING");
    expect(JSON.stringify(res.body)).not.toContain("fileKey");
  });

  it("returns 404 for a malformed or unknown job id", async () => {
    const { token, orgId, wsId } = await setup();
    const bad = await request(app).get(`${jobsUrl(orgId, wsId)}/not-a-uuid`).set(auth(token));
    const missing = await request(app)
      .get(`${jobsUrl(orgId, wsId)}/00000000-0000-4000-8000-000000000000`)
      .set(auth(token));
    expect(bad.status).toBe(404);
    expect(missing.status).toBe(404);
  });

  it("does not expose another workspace's job", async () => {
    const { token, orgId, wsId } = await setup();
    const id = await uploadOne(token, orgId, wsId);
    const ws2 = await request(app)
      .post(`/api/v1/organizations/${orgId}/workspaces`)
      .set(auth(token))
      .send({ name: "Other" });
    const res = await request(app)
      .get(`${jobsUrl(orgId, ws2.body.data.id as string)}/${id}`)
      .set(auth(token));
    expect(res.status).toBe(404);
  });

  it("only retries FAILED jobs", async () => {
    const { token, orgId, wsId } = await setup();
    const id = await uploadOne(token, orgId, wsId);
    const pending = await request(app).post(`${jobsUrl(orgId, wsId)}/${id}/retry`).set(auth(token));
    expect(pending.status).toBe(409);
    await prisma.ingestionJob.update({ where: { id }, data: { status: "FAILED" } });
    const failed = await request(app).post(`${jobsUrl(orgId, wsId)}/${id}/retry`).set(auth(token));
    expect(failed.status).toBe(202);
    const job = await prisma.ingestionJob.findUnique({ where: { id } });
    expect(job?.status).toBe("PENDING");
  });

  it("lets a viewer read but not retry", async () => {
    const { token, orgId, wsId } = await setup();
    const id = await uploadOne(token, orgId, wsId);
    const viewer = await registerUser("v@example.com");
    await request(app)
      .post(`/api/v1/organizations/${orgId}/members`)
      .set(auth(token))
      .send({ email: "v@example.com", role: "VIEWER" });
    const read = await request(app).get(`${jobsUrl(orgId, wsId)}/${id}`).set(auth(viewer));
    const retry = await request(app).post(`${jobsUrl(orgId, wsId)}/${id}/retry`).set(auth(viewer));
    expect(read.status).toBe(200);
    expect(retry.status).toBe(403);
  });
});
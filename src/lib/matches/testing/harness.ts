import { type ChildProcess, spawn } from "node:child_process";
import { createHmac, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { type AddressInfo, createServer as createTcpServer } from "node:net";
import { Pool, type QueryResultRow } from "pg";
import type { TestProject } from "vitest/node";
import setupPostgres from "../../../../tests/db/global-setup";

/**
 * A real Postgres with our migrations behind a real PostgREST, which is what the Supabase client talks to in
 * production. Set POSTGREST_BIN to a PostgREST binary to run the tests that need it.
 */

const JWT_SECRET = "test-only-jwt-secret-with-enough-length";
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");

function serviceToken(): string {
  const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ role: "service_role" })}`;
  return `${body}.${createHmac("sha256", JWT_SECRET).update(body).digest("base64url")}`;
}

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createTcpServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

async function readAll(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export type WorkerCall = { body: string; headers: Headers };

export interface Harness {
  /** Base address for the app, Supabase and the fake worker. */
  url: string;
  serviceKey: string;
  /** Requests the fake worker received. */
  dispatches: WorkerCall[];
  /** What the fake worker answers. */
  workerStatus: number;
  /** Paths whose database requests fail, to test outages. */
  failPaths: RegExp | null;
  /** Runs before a database request is passed on, to act between two steps of the code under test. */
  before: ((method: string, path: string) => Promise<void>) | null;
  /** Called for POST /api/worker/callback. */
  callback: ((request: Request) => Promise<Response>) | null;
  sql<R extends QueryResultRow>(text: string, params?: unknown[]): Promise<R[]>;
  createUser(options?: { onboarded?: boolean }): Promise<string>;
  stop(): Promise<void>;
}

export async function startHarness(postgrestBin: string): Promise<Harness> {
  let databaseUrl = "";
  const stopPostgres = await setupPostgres({
    provide: (_name: string, value: string) => {
      databaseUrl = value;
    },
  } as unknown as TestProject);
  const pool = new Pool({ connectionString: databaseUrl, max: 5 });
  const restPort = await freePort();
  const rest: ChildProcess = spawn(postgrestBin, [], {
    stdio: "ignore",
    env: {
      PATH: process.env.PATH,
      PGRST_DB_URI: databaseUrl,
      PGRST_DB_SCHEMAS: "public",
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: JWT_SECRET,
      PGRST_SERVER_HOST: "127.0.0.1",
      PGRST_SERVER_PORT: String(restPort),
      // Supabase's default.
      PGRST_DB_MAX_ROWS: "1000",
    } as Partial<NodeJS.ProcessEnv> as NodeJS.ProcessEnv,
  });
  const restUrl = `http://127.0.0.1:${restPort}`;

  const harness: Harness = {
    url: "",
    serviceKey: serviceToken(),
    dispatches: [],
    workerStatus: 202,
    failPaths: null,
    before: null,
    callback: null,
    async sql<R extends QueryResultRow>(text: string, params: unknown[] = []) {
      return (await pool.query<R>(text, params)).rows;
    },
    async createUser({ onboarded = true } = {}) {
      const id = randomUUID();
      await pool.query("insert into auth.users (id, email) values ($1, $2)", [
        id,
        `${id}@example.test`,
      ]);
      if (onboarded) {
        await pool.query(
          "update profiles set age_confirmed_at = now(), terms_accepted_at = now(), terms_version = 'test' where id = $1",
          [id],
        );
      }
      return id;
    },
    async stop() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rest.kill();
      await pool.end();
      await stopPostgres();
    },
  };

  const server: Server = createServer(async (request, response) => {
    const path = request.url ?? "/";
    const body = await readAll(request);
    const headers = new Headers();
    for (const [name, value] of Object.entries(request.headers)) {
      if (typeof value === "string") headers.set(name, value);
    }
    let result: Response;
    try {
      if (path.startsWith("/rest/v1")) {
        await harness.before?.(request.method ?? "GET", path);
        if (harness.failPaths?.test(path)) {
          result = Response.json({ message: "down" }, { status: 503 });
        } else {
          for (const name of ["host", "connection", "content-length"]) headers.delete(name);
          result = await fetch(restUrl + path.slice("/rest/v1".length), {
            method: request.method,
            headers,
            ...(body.length > 0 && { body: new Uint8Array(body) }),
          });
        }
      } else if (path.startsWith("/auth/v1/admin/users/")) {
        const id = path.split("/").pop();
        const { rows } = await pool.query("select id, email from auth.users where id = $1", [id]);
        result = Response.json(rows[0] ?? {}, { status: rows[0] ? 200 : 404 });
      } else if (path === "/worker") {
        harness.dispatches.push({ body: body.toString(), headers });
        result = new Response(null, { status: harness.workerStatus });
      } else if (path === "/api/worker/callback" && harness.callback) {
        result = await harness.callback(
          new Request(harness.url + path, {
            method: "POST",
            headers,
            body: new Uint8Array(body),
          }),
        );
      } else if (path.startsWith("/sample/")) {
        result = new Response("sample video bytes");
      } else {
        result = new Response(null, { status: 404 });
      }
    } catch {
      result = new Response(null, { status: 502 });
    }
    const kept = ["content-type", "content-range", "preference-applied", "location"];
    response.writeHead(
      result.status,
      Object.fromEntries([...result.headers].filter(([name]) => kept.includes(name))),
    );
    response.end(Buffer.from(await result.arrayBuffer()));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  harness.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  for (let attempt = 0; ; attempt += 1) {
    const ready = await fetch(`${restUrl}/rate_limits`, {
      headers: { authorization: `Bearer ${harness.serviceKey}` },
    }).then(
      (answer) => answer.ok,
      () => false,
    );
    if (ready) return harness;
    if (attempt > 100) {
      await harness.stop();
      throw new Error("PostgREST did not start.");
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

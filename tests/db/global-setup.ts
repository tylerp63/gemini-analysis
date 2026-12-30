import { execFileSync } from "node:child_process";
import { chownSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const ROOT = path.resolve(import.meta.dirname, "../..");

/**
 * Uses TEST_DATABASE_ADMIN_URL when it is set. That server must be disposable: roles are created on it, and
 * a temporary database is made and dropped. Otherwise starts a private Postgres from the local install and
 * removes it afterwards.
 */
export default async function setup(project: TestProject) {
  const external = process.env.TEST_DATABASE_ADMIN_URL;
  const server = external ? { url: external, stop: () => undefined } : await startPostgres();
  const name = `spf_test_${process.pid}_${Date.now()}`;

  try {
    await run(server.url, [`create database ${name}`]);
    const url = new URL(server.url);
    url.pathname = `/${name}`;
    const migrations = path.join(ROOT, "supabase/migrations");
    await run(url.href, [
      readFileSync(path.join(import.meta.dirname, "bootstrap.sql"), "utf8"),
      ...readdirSync(migrations)
        .filter((file) => file.endsWith(".sql"))
        .sort()
        .map((file) => readFileSync(path.join(migrations, file), "utf8")),
    ]);
    project.provide("databaseUrl", url.href);
  } catch (error) {
    server.stop();
    throw error;
  }

  return async () => {
    try {
      await run(server.url, [`drop database if exists ${name} with (force)`]);
    } finally {
      server.stop();
    }
  };
}

async function run(url: string, statements: string[]) {
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    for (const statement of statements) await client.query(statement);
  } finally {
    await client.end();
  }
}

function findBin(): string {
  const base = "/usr/lib/postgresql";
  const versions = existsSync(base) ? readdirSync(base).sort((a, b) => Number(b) - Number(a)) : [];
  const candidates = [
    process.env.PG_BIN,
    ...versions.map((version) => path.join(base, version, "bin")),
    ...(process.env.PATH ?? "").split(":"),
    "/opt/homebrew/opt/postgresql/bin",
  ];
  const found = candidates.find((dir) => dir && existsSync(path.join(dir, "initdb")));
  if (!found) {
    throw new Error("Postgres was not found. Install it, or set PG_BIN or TEST_DATABASE_ADMIN_URL.");
  }
  return found;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => resolve(typeof address === "object" && address ? address.port : 0));
    });
  });
}

async function startPostgres() {
  const bin = findBin();
  const dir = mkdtempSync(path.join(tmpdir(), "spf-pg-"));
  const data = path.join(dir, "data");
  const port = await freePort();

  // Postgres refuses to run as root, so containers use the packaged postgres account.
  const account = process.getuid?.() === 0 ? "postgres" : null;
  if (account) {
    const id = (flag: string) => Number(execFileSync("id", [flag, account], { encoding: "utf8" }));
    chownSync(dir, id("-u"), id("-g"));
  }
  const exec = (command: string, args: string[]) => {
    const file = path.join(bin, command);
    // Postgres keeps inherited pipes open after pg_ctl returns, so its output goes to a log file.
    const options = { cwd: dir, stdio: "ignore" as const };
    if (account) execFileSync("runuser", ["-u", account, "--", file, ...args], options);
    else execFileSync(file, args, options);
  };
  const stop = () => {
    try {
      if (existsSync(path.join(data, "postmaster.pid"))) exec("pg_ctl", ["-D", data, "-m", "immediate", "stop"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  try {
    exec("initdb", ["-D", data, "-U", "postgres", "-A", "trust", "-E", "UTF8", "--no-sync"]);
    const flags = `-c listen_addresses=127.0.0.1 -p ${port} -c unix_socket_directories='' -c fsync=off`;
    exec("pg_ctl", ["-D", data, "-w", "-l", path.join(dir, "postgres.log"), "-o", flags, "start"]);
  } catch (error) {
    stop();
    throw error;
  }
  return { url: `postgres://postgres@127.0.0.1:${port}/postgres`, stop };
}

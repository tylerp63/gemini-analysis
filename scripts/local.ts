/**
 * The local services behind development and end-to-end tests: Supabase and an S3 server, both in Docker.
 *
 *   npm run local:start   start them, prepare the bucket and write .env.local if there is none
 *   npm run local:stop    stop them and delete their data
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CreateBucketCommand, PutBucketCorsCommand, S3Client } from "@aws-sdk/client-s3";

const ROOT = path.resolve(import.meta.dirname, "..");
const STORAGE = {
  // Not used to build an address, because the endpoint is set. The app still requires one.
  R2_ACCOUNT_ID: "local",
  R2_ACCESS_KEY_ID: "local-access",
  R2_SECRET_ACCESS_KEY: "local-only-not-a-secret",
  R2_BUCKET: "videos",
  R2_ENDPOINT: "http://127.0.0.1:54330",
};

const run = (command: string, args: string[]) =>
  execFileSync(command, args, { cwd: ROOT, stdio: "inherit" });

/** Everything the app needs to run against the local services, with the simulated worker. */
export function localEnv(appUrl: string): Record<string, string> {
  let status: Record<string, string>;
  try {
    const output = execFileSync("npx", ["supabase", "status", "--output", "json"], {
      cwd: ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    status = JSON.parse(output.slice(output.indexOf("{"))) as Record<string, string>;
  } catch {
    throw new Error("The local services are not running. Start them with: npm run local:start");
  }
  const { API_URL, PUBLISHABLE_KEY, SECRET_KEY } = status;
  if (!API_URL || !PUBLISHABLE_KEY || !SECRET_KEY) {
    throw new Error("`supabase status` did not report an address and keys.");
  }
  return {
    NEXT_PUBLIC_APP_URL: appUrl,
    NEXT_PUBLIC_SUPABASE_URL: API_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
    SUPABASE_SECRET_KEY: SECRET_KEY,
    ...STORAGE,
    WORKER_MODE: "mock",
    WORKER_SHARED_SECRET: randomBytes(32).toString("hex"),
    CRON_SECRET: randomBytes(16).toString("hex"),
  };
}

export function localStorageClient(): S3Client {
  return new S3Client({
    region: "auto",
    endpoint: STORAGE.R2_ENDPOINT,
    forcePathStyle: true,
    credentials: {
      accessKeyId: STORAGE.R2_ACCESS_KEY_ID,
      secretAccessKey: STORAGE.R2_SECRET_ACCESS_KEY,
    },
  });
}

/** Creates the bucket with the same browser rules the R2 bucket needs. See docs/LAUNCH.md. */
async function prepareBucket(): Promise<void> {
  const client = localStorageClient();
  for (let attempt = 1; ; attempt += 1) {
    try {
      await client.send(new CreateBucketCommand({ Bucket: STORAGE.R2_BUCKET }));
      break;
    } catch (error) {
      const name = (error as Error).name;
      if (name === "BucketAlreadyExists" || name === "BucketAlreadyOwnedByYou") break;
      if (attempt === 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  const { rules } = JSON.parse(readFileSync(path.join(ROOT, "docs/r2-cors.json"), "utf8")) as {
    rules: { allowed: { methods: string[]; headers: string[] }; exposeHeaders: string[]; maxAgeSeconds: number }[];
  };
  await client.send(
    new PutBucketCorsCommand({
      Bucket: STORAGE.R2_BUCKET,
      CORSConfiguration: {
        CORSRules: rules.map((rule) => ({
          AllowedOrigins: ["http://localhost:3000", "http://localhost:3100"],
          AllowedMethods: rule.allowed.methods,
          AllowedHeaders: rule.allowed.headers,
          ExposeHeaders: rule.exposeHeaders,
          MaxAgeSeconds: rule.maxAgeSeconds,
        })),
      },
    }),
  );
}

async function start(): Promise<void> {
  run("npx", ["supabase", "start"]);
  run("docker", ["compose", "up", "--detach"]);
  await prepareBucket();

  const file = path.join(ROOT, ".env.local");
  if (existsSync(file)) {
    console.warn("Kept your .env.local. Delete it and run this again for one that uses the local services.");
    return;
  }
  const lines = Object.entries(localEnv("http://localhost:3000")).map(([name, value]) => `${name}=${value}`);
  writeFileSync(file, `# Written by npm run local:start\n${lines.join("\n")}\n`, { mode: 0o600 });
  console.warn("Wrote .env.local. Run npm run dev, and read emails at http://127.0.0.1:54324");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "start") await start();
  else if (process.argv[2] === "stop") {
    run("docker", ["compose", "down", "--volumes"]);
    run("npx", ["supabase", "stop", "--no-backup"]);
  } else {
    console.error("Usage: tsx scripts/local.ts start|stop");
    process.exitCode = 1;
  }
}

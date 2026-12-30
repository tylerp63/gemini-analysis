import { createHash, randomBytes, randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { JOB_USER_COLUMNS, SHARE_LINK_USER_COLUMNS } from "@/lib/contracts";
import { as, asUser, call, createMatch, createUser, grant, reserve, samplePayload, server } from "./helpers";

const DENIED = { code: "42501" };
const TABLES = [
  "profiles",
  "subscriptions",
  "credit_grants",
  "credit_uses",
  "stripe_events",
  "matches",
  "match_events",
  "jobs",
  "highlights",
  "share_links",
  "rate_limits",
  "deleted_accounts",
];

let alice: string;
let bob: string;
let match: string;

/** Every user table gets a row for Alice. */
beforeAll(async () => {
  alice = await createUser({ display_name: "Alice" });
  bob = await createUser();
  await grant(alice, "purchase", 2);
  match = await createMatch(alice);
  const job = await reserve(alice, match);
  await call("complete_analysis", job, samplePayload());
  await server(
    `insert into public.subscriptions (user_id, stripe_subscription_id, plan, status)
     values ($1, 'sub_alice', 'player', 'active')`,
    [alice],
  );
  await server(
    `insert into public.highlights (match_id, user_id, title, clips) values ($1, $2, 'Best', '[]')`,
    [match, alice],
  );
  await server("insert into public.share_links (match_id, user_id, token_hash) values ($1, $2, $3)", [
    match,
    alice,
    createHash("sha256").update(randomBytes(32)).digest("hex"),
  ]);
  await server("insert into public.stripe_events (id, type) values ('evt_1', 'invoice.paid')");
  await call("hit_rate_limit", "test", 5, 60);
});

const visible: [table: string, columns: string][] = [
  ["profiles", "id"],
  ["subscriptions", "*"],
  ["credit_grants", "*"],
  ["credit_uses", "*"],
  ["matches", "*"],
  ["match_events", "*"],
  ["jobs", JOB_USER_COLUMNS],
  ["highlights", "*"],
  ["share_links", SHARE_LINK_USER_COLUMNS],
];

describe("reading", () => {
  it("has row level security on every table in the schema", async () => {
    const { rows } = await as("postgres", null, (db) =>
      db.query<{ relname: string; relrowsecurity: boolean }>(
        `select relname, relrowsecurity from pg_class
         where relnamespace = 'public'::regnamespace and relkind = 'r'`,
      ),
    );
    expect(rows.map((row) => row.relname).sort()).toEqual([...TABLES].sort());
    expect(rows.every((row) => row.relrowsecurity)).toBe(true);
  });

  it.each(visible)("%s: the owner sees rows and another user sees none", async (table, columns) => {
    const mine = await asUser(alice, `select ${columns} from public.${table}`);
    expect(mine.rowCount).toBeGreaterThan(0);
    const theirs = await asUser<{ id: string }>(bob, `select ${columns} from public.${table}`);
    // Bob has his own profile and nothing else.
    expect(theirs.rows.filter((row) => table !== "profiles" || row.id !== bob)).toEqual([]);
  });

  it.each(TABLES)("%s: signed-out visitors are refused", async (table) => {
    await expect(as("anon", null, (db) => db.query(`select 1 from public.${table}`))).rejects.toMatchObject(
      DENIED,
    );
  });

  it.each([
    ["stripe_events", "id"],
    ["rate_limits", "key"],
    ["deleted_accounts", "id"],
    ["share_links", "token_hash"],
    ["jobs", "cost_usd"],
    ["jobs", "usage"],
    ["jobs", "error_message"],
  ])("%s.%s is never readable by users", async (table, column) => {
    await expect(asUser(alice, `select ${column} from public.${table}`)).rejects.toMatchObject(DENIED);
  });
});

describe("writing", () => {
  it("lets users change only their name and email preference", async () => {
    const result = await asUser(
      alice,
      "update public.profiles set display_name = 'Al', email_reports = false where id = $1",
      [alice],
    );
    expect(result.rowCount).toBe(1);
    const others = await asUser(alice, "update public.profiles set display_name = 'x' where id = $1", [bob]);
    expect(others.rowCount).toBe(0);
  });

  it.each([
    "id = gen_random_uuid()",
    "free_trial_used_at = null",
    "age_confirmed_at = now()",
    "terms_accepted_at = now()",
    "terms_version = 'x'",
    "stripe_customer_id = 'cus_x'",
    "created_at = now()",
  ])("refuses profiles.%s", async (assignment) => {
    await expect(
      asUser(alice, `update public.profiles set ${assignment} where id = $1`, [alice]),
    ).rejects.toMatchObject(DENIED);
  });

  it.each(TABLES.filter((table) => table !== "profiles"))("%s: users cannot write", async (table) => {
    const { rows } = await as("postgres", null, (db) =>
      db.query<{ column_name: string }>(
        `select column_name from information_schema.columns
         where table_schema = 'public' and table_name = $1 limit 1`,
        [table],
      ),
    );
    const column = rows[0]!.column_name;
    for (const sql of [
      `insert into public.${table} default values`,
      `update public.${table} set ${column} = ${column}`,
      `delete from public.${table}`,
      `truncate public.${table}`,
    ]) {
      await expect(asUser(alice, sql), sql).rejects.toMatchObject(DENIED);
    }
  });

  it("refuses inserting and deleting profiles", async () => {
    for (const sql of ["insert into public.profiles default values", "delete from public.profiles"]) {
      await expect(asUser(alice, sql)).rejects.toMatchObject(DENIED);
    }
  });
});

describe("functions", () => {
  it("runs none of ours for signed-in or signed-out callers", async () => {
    const { rows } = await as("postgres", null, (db) =>
      db.query<{ name: string; role: string; allowed: boolean; definer: boolean; config: string[] | null }>(
        `select p.proname as name, r.role, p.prosecdef as definer, p.proconfig as config,
                has_function_privilege(r.role, p.oid, 'execute') as allowed
         from pg_proc p cross join (values ('anon'), ('authenticated')) as r(role)
         where p.pronamespace = 'public'::regnamespace`,
      ),
    );
    expect(new Set(rows.map((row) => row.name)).size).toBe(12);
    expect(rows.filter((row) => row.allowed)).toEqual([]);
    expect(rows.every((row) => row.config?.includes('search_path=""'))).toBe(true);
    expect(new Set(rows.filter((row) => !row.definer).map((row) => row.name))).toEqual(
      new Set(["set_updated_at", "clear_password"]),
    );
  });
});

describe("accounts", () => {
  it("creates a profile with a name, and takes no age or terms from signup data", async () => {
    const id = await createUser({ display_name: " Sam ", age_confirmed: true, terms_version: "forged" });
    const [profile] = await server("select * from public.profiles where id = $1", [id]);
    expect(profile).toMatchObject({
      display_name: "Sam",
      email_reports: true,
      age_confirmed_at: null,
      terms_accepted_at: null,
      terms_version: null,
    });
  });

  it("shortens long names", async () => {
    const id = await createUser({ full_name: "x".repeat(200) });
    const [profile] = await server("select * from public.profiles where id = $1", [id]);
    expect(profile!.display_name).toHaveLength(80);
  });

  it("never stores a password", async () => {
    const id = randomUUID();
    const stored = await as("postgres", null, async (db) => {
      const read = "returning encrypted_password";
      const added = await db.query(
        `insert into auth.users (id, email, encrypted_password) values ($1, $2, 'hash') ${read}`,
        [id, `${id}@example.test`],
      );
      const changed = await db.query(
        `update auth.users set encrypted_password = 'hash' where id = $1 ${read}`,
        [id],
      );
      return [...added.rows, ...changed.rows];
    });
    expect(stored).toEqual([{ encrypted_password: null }, { encrypted_password: null }]);
  });

  it("deletes everything with the user", async () => {
    const user = await createUser();
    await grant(user, "purchase", 1);
    const own = await createMatch(user);
    const job = await reserve(user, own);
    await call("complete_analysis", job, samplePayload());
    await as("postgres", null, (db) => db.query("delete from auth.users where id = $1", [user]));
    for (const table of ["matches", "jobs", "credit_grants", "credit_uses"]) {
      expect(await server(`select 1 from public.${table} where user_id = $1`, [user]), table).toEqual([]);
    }
    expect(await server("select 1 from public.match_events where match_id = $1", [own])).toEqual([]);
  });
});

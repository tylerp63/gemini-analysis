import Stripe from "stripe";

/** Test doubles for billing: a fake Stripe server behind the real SDK, and a small in-memory database. */

export const PRICES = { player: "price_player", plus: "price_plus", extra: "price_extra" };
export const WEBHOOK_SECRET = "whsec_test_only";

export function stubStripeEnv(stub: (name: string, value: string) => unknown): void {
  stub("STRIPE_SECRET_KEY", "sk_test_fake");
  stub("STRIPE_WEBHOOK_SECRET", WEBHOOK_SECRET);
  stub("STRIPE_PRICE_PLAYER", PRICES.player);
  stub("STRIPE_PRICE_PLUS", PRICES.plus);
  stub("STRIPE_PRICE_EXTRA", PRICES.extra);
  stub("NEXT_PUBLIC_APP_URL", "http://localhost:3000");
}

type Json = Record<string, unknown>;
interface StripeCall {
  method: string;
  path: string;
  params: URLSearchParams;
}
type Reply = Json | { status: number; body: Json };

/** Answers the SDK's HTTP requests. Unknown requests fail with resource_missing, as Stripe would. */
export class FakeStripeServer {
  readonly calls: StripeCall[] = [];
  private readonly routes = new Map<string, (call: StripeCall) => Reply>();

  readonly client = new Stripe("sk_test_fake", {
    maxNetworkRetries: 0,
    httpClient: Stripe.createFetchHttpClient((input: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(this.respond(String(input), init)),
    ),
  });

  /** `on("GET /v1/charges/ch_1", ...)`. A later call for the same route replaces the earlier one. */
  on(route: string, reply: Reply | ((call: StripeCall) => Reply)): this {
    this.routes.set(route, typeof reply === "function" ? reply : () => reply);
    return this;
  }

  list(route: string, data: Json[] | ((call: StripeCall) => Json[])): this {
    return this.on(route, (call) => ({
      object: "list",
      has_more: false,
      url: call.path,
      data: typeof data === "function" ? data(call) : data,
    }));
  }

  find(route: string): StripeCall[] {
    return this.calls.filter((call) => `${call.method} ${call.path}` === route);
  }

  private respond(address: string, init: RequestInit = {}): Response {
    const url = new URL(address);
    const params = new URLSearchParams(init.body ? String(init.body) : url.search);
    const call = { method: init.method ?? "GET", path: url.pathname, params };
    this.calls.push(call);
    const reply = this.routes.get(`${call.method} ${call.path}`)?.(call) ?? missing(call.path);
    const { status, body } =
      typeof reply.status === "number" ? (reply as { status: number; body: Json }) : { status: 200, body: reply };
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json", "Request-Id": "req_test" },
    });
  }
}

export const stripeFailure = (status: number, code?: string): Reply => ({
  status,
  body: { error: { type: status < 500 ? "invalid_request_error" : "api_error", code, message: "Test" } },
});
const missing = (path: string): Reply => ({
  status: 404,
  body: { error: { type: "invalid_request_error", code: "resource_missing", message: `No such: ${path}` } },
});

type Row = Record<string, unknown>;
type Result = { data: unknown; error: { message: string; code?: string } | null };

const PRIMARY_KEYS: Record<string, string> = { subscriptions: "user_id" };

/** Implements only the query methods billing uses. Function behavior copies supabase/migrations. */
export class FakeDatabase {
  readonly tables: Record<string, Row[]> = {
    profiles: [],
    subscriptions: [],
    credit_grants: [],
    stripe_events: [],
  };
  readonly deletedUsers: string[] = [];
  /** Set to make the next grant fail, as a dropped connection would. */
  failNextGrant = false;

  readonly auth = {
    admin: {
      deleteUser: async (id: string): Promise<{ error: { status: number } | null }> => {
        this.deletedUsers.push(id);
        this.tables.profiles = this.tables.profiles!.filter((row) => row.id !== id);
        return { error: null };
      },
    },
  };

  from(table: string): FakeQuery {
    return new FakeQuery(this.tables, table);
  }

  async rpc(name: string, args: Row): Promise<Result> {
    const grants = this.tables.credit_grants!;
    if (name === "hit_rate_limit") return { data: true, error: null };
    if (name === "grant_credits") {
      if (this.failNextGrant) {
        this.failNextGrant = false;
        return { data: null, error: { message: "connection lost", code: "08006" } };
      }
      if (grants.some((row) => row.source_ref === args.p_source_ref)) return { data: false, error: null };
      grants.push({
        user_id: args.p_user,
        kind: args.p_kind,
        amount: args.p_amount,
        remaining: args.p_amount,
        expires_at: args.p_expires,
        source_ref: args.p_source_ref,
        revoked_at: null,
      });
      return { data: true, error: null };
    }
    if (name === "revoke_grant") {
      const grant = grants.find((row) => row.source_ref === args.p_source_ref && !row.revoked_at);
      if (!grant) return { data: 0, error: null };
      const removed = grant.remaining;
      Object.assign(grant, { remaining: 0, revoked_at: new Date().toISOString() });
      return { data: removed, error: null };
    }
    throw new Error(`Unexpected function ${name}`);
  }

  credits(): number {
    return this.tables.credit_grants!.reduce((sum, row) => sum + Number(row.remaining), 0);
  }
}

class FakeQuery implements PromiseLike<Result> {
  private readonly filters: ((row: Row) => boolean)[] = [];
  private action: () => Row[] = () => this.matching();
  private single = false;

  constructor(
    private readonly tables: Record<string, Row[]>,
    private readonly table: string,
  ) {}

  select(_columns?: string): this {
    return this;
  }
  eq(column: string, value: unknown): this {
    return this.where((row) => row[column] === value);
  }
  neq(column: string, value: unknown): this {
    return this.where((row) => row[column] !== value);
  }
  is(column: string, value: null): this {
    return this.where((row) => (row[column] ?? null) === value);
  }
  gt(column: string, value: number): this {
    return this.where((row) => Number(row[column]) > value);
  }
  lte(column: string, value: string): this {
    return this.where((row) => typeof row[column] === "string" && row[column] <= value);
  }
  maybeSingle(): this {
    this.single = true;
    return this;
  }
  update(values: Row): this {
    this.action = () => this.matching().map((row) => Object.assign(row, values));
    return this;
  }
  upsert(values: Row, _options: { onConflict: string; ignoreDuplicates: true }): this {
    const key = PRIMARY_KEYS[this.table] ?? "id";
    this.action = () => {
      if (this.rows.some((row) => row[key] === values[key])) return [];
      const row = { ...values };
      this.rows.push(row);
      return [row];
    };
    return this;
  }
  delete(): this {
    this.action = () => {
      const gone = this.matching();
      this.tables[this.table] = this.rows.filter((row) => !gone.includes(row));
      return gone;
    };
    return this;
  }
  then<A = Result, B = never>(
    resolve?: ((value: Result) => A | PromiseLike<A>) | null,
    reject?: ((reason: unknown) => B | PromiseLike<B>) | null,
  ): Promise<A | B> {
    return Promise.resolve()
      .then((): Result => {
        const rows = this.action().map((row) => ({ ...row }));
        return { data: this.single ? (rows[0] ?? null) : rows, error: null };
      })
      .then(resolve, reject);
  }

  private get rows(): Row[] {
    return (this.tables[this.table] ??= []);
  }
  private where(filter: (row: Row) => boolean): this {
    this.filters.push(filter);
    return this;
  }
  private matching(): Row[] {
    return this.rows.filter((row) => this.filters.every((filter) => filter(row)));
  }
}

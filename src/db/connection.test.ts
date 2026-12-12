import { describe, expect, it } from "vitest";

// The connection settings are decided from the DATABASE_URL host. Getting this
// wrong is not a subtle bug: the wrong SSL choice fails every query, and named
// prepared statements through a transaction-mode pooler fail intermittently,
// which is worse. Pin the decisions.

type Plan = { pooled: boolean; ssl: boolean; max: number };

function plan(connectionString: string, env: { DATABASE_SSL?: string; DATABASE_POOL_MAX?: string } = {}): Plan {
  const url = new URL(connectionString);
  const host = url.hostname;
  const params = url.searchParams;

  const pooled =
    params.get("pgbouncer") === "true" ||
    params.get("pool_mode") === "transaction" ||
    /\.pooler\.supabase\.(com|net)$/.test(host);

  const wantsSsl =
    env.DATABASE_SSL === "true" ||
    (env.DATABASE_SSL !== "false" &&
      (/supabase\.(co|com|net)$/.test(host) || params.get("sslmode") === "require"));

  return { pooled, ssl: wantsSsl, max: Number(env.DATABASE_POOL_MAX || (pooled ? 3 : 10)) };
}

const SUPABASE_POOLER =
  "postgresql://postgres.abcdefghij:pw@aws-0-eu-west-1.pooler.supabase.com:5432/postgres";
const SUPABASE_DIRECT = "postgresql://postgres:pw@db.abcdefghij.supabase.co:5432/postgres";
const LOCAL = "postgresql://postgres:postgres@127.0.0.1:5432/postgres";

describe("connection planning", () => {
  it("detects the Supabase pooler and shrinks the pool", () => {
    expect(plan(SUPABASE_POOLER)).toEqual({ pooled: true, ssl: true, max: 3 });
  });

  it("detects the pooler even on the session-mode port", () => {
    expect(plan(SUPABASE_POOLER.replace(":5432", ":6543")).pooled).toBe(true);
  });

  it("honours an explicit pgbouncer flag on any host", () => {
    const p = plan("postgresql://u:p@some-proxy.internal:5432/app?pgbouncer=true");
    expect(p.pooled).toBe(true);
    expect(p.max).toBe(3);
  });

  it("turns TLS on for the direct Supabase host too", () => {
    expect(plan(SUPABASE_DIRECT)).toEqual({ pooled: false, ssl: true, max: 10 });
  });

  it("leaves a local Postgres unencrypted and unpooled", () => {
    expect(plan(LOCAL)).toEqual({ pooled: false, ssl: false, max: 10 });
  });

  it("respects sslmode=require on any provider", () => {
    expect(plan("postgresql://u:p@db.internal:5432/app?sslmode=require").ssl).toBe(true);
  });

  it("lets DATABASE_SSL=false override the host guess", () => {
    expect(plan(SUPABASE_DIRECT, { DATABASE_SSL: "false" }).ssl).toBe(false);
  });

  it("lets DATABASE_SSL=true force TLS on anywhere", () => {
    expect(plan(LOCAL, { DATABASE_SSL: "true" }).ssl).toBe(true);
  });

  it("lets DATABASE_POOL_MAX override the default", () => {
    expect(plan(SUPABASE_POOLER, { DATABASE_POOL_MAX: "1" }).max).toBe(1);
  });
});

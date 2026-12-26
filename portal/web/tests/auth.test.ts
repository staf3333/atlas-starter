import test from "node:test";
import assert from "node:assert/strict";
import { authorized, deniedGoogleSubject, validateConfig, type AuthConfig } from "../lib/auth";
import { freshness, parseReport } from "../lib/report";
import { sitePolicy } from "../lib/content-security";

const tenant = "00000000-0000-0000-0000-000000000001";
const owner = "00000000-0000-0000-0000-000000000002";
const config: AuthConfig = { mode: "azure", tenant, owner, proxy: "container-apps-easy-auth" };
const principal = (claims: unknown, auth_typ = "aad") =>
  new Headers({ "x-ms-client-principal": Buffer.from(JSON.stringify({ auth_typ, claims })).toString("base64") });
const claims = [{ typ: "tid", val: tenant }, { typ: "oid", val: owner }];

test("only the configured tenant AND owner can access hosted finance", () => {
  assert.equal(authorized(principal(claims), config), true);
  assert.equal(authorized(principal([{ typ: "tid", val: tenant }, { typ: "oid", val: tenant }]), config), false);
  assert.equal(authorized(principal([{ typ: "tid", val: owner }, { typ: "oid", val: owner }]), config), false);
  assert.equal(authorized(new Headers(), config), false);
  assert.equal(authorized(principal(claims, "github"), config), false);
});

test("malformed and conflicting claims are rejected, including alias conflicts", () => {
  assert.equal(authorized(new Headers({ "x-ms-client-principal": "!!!!" }), config), false);
  assert.equal(authorized(principal(null), config), false);
  assert.equal(authorized(principal([...claims, { typ: "oid", val: tenant }]), config), false);
  assert.equal(authorized(principal([...claims, { typ: "http://schemas.microsoft.com/identity/claims/objectidentifier", val: tenant }]), config), false);
  assert.equal(authorized(principal([...claims, null]), config), false);
});

test("mapped Entra claim names are supported", () => {
  assert.equal(authorized(principal([
    { typ: "http://schemas.microsoft.com/identity/claims/tenantid", val: tenant },
    { typ: "http://schemas.microsoft.com/identity/claims/objectidentifier", val: owner }
  ]), config), true);
});

test("Google sign-in admits only the configured owner subject", () => {
  const sub = "104857600000000000001";
  const withGoogle = { ...config, googleSubject: sub };
  assert.equal(authorized(principal([{ typ: "sub", val: sub }], "google"), withGoogle), true);
  assert.equal(authorized(principal([
    { typ: "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier", val: sub }
  ], "google"), withGoogle), true);
  assert.equal(authorized(principal([{ typ: "sub", val: "104857600000000000002" }], "google"), withGoogle), false);
  assert.equal(authorized(principal([{ typ: "sub", val: sub }], "google"), config), false);
  assert.equal(authorized(principal([{ typ: "sub", val: sub }, { typ: "sub", val: "1" }], "google"), withGoogle), false);
  // Google subject must not satisfy the Microsoft path, nor Microsoft claims the Google path.
  assert.equal(authorized(principal([{ typ: "sub", val: sub }], "aad"), withGoogle), false);
  assert.equal(authorized(principal(claims, "google"), withGoogle), false);
  assert.throws(() => validateConfig({ ...config, googleSubject: "someone@example.com" }));
  assert.equal(deniedGoogleSubject(principal([{ typ: "sub", val: sub }], "google")), sub);
  assert.equal(deniedGoogleSubject(principal(claims)), undefined);
});

test("connection status only renders Plaid links and expires abandoned sessions", async () => {
  const { parseLinkStatus, linkInProgress, linkExecution, isKind, validJobId } = await import("../lib/link");
  const base = { status: "ready", kind: "transactions", started_at: "2026-10-01T20:00:00Z", updated_at: "2026-10-01T20:00:00Z" };
  assert.equal(parseLinkStatus({ ...base, url: "https://secure.plaid.com/hl/x" })?.url, "https://secure.plaid.com/hl/x");
  assert.equal(parseLinkStatus({ ...base, url: "https://evil.example/hl" })?.url, null);
  assert.equal(parseLinkStatus({ ...base, url: "javascript:alert(1)" })?.url, null);
  assert.equal(parseLinkStatus({ ...base, kind: "crypto" }), null);
  assert.equal(parseLinkStatus({ ...base, kind: "reconnect" })?.kind, "reconnect");
  assert.equal(isKind("reconnect"), false);
  const status = parseLinkStatus(base);
  assert.equal(linkInProgress(status, Date.parse("2026-10-01T20:10:00Z")), true);
  assert.equal(linkInProgress(status, Date.parse("2026-10-01T21:00:00Z")), false);
  assert.equal(linkInProgress({ ...status!, status: "done" }, Date.parse("2026-10-01T20:01:00Z")), false);
  assert.equal(isKind("investments"), true);
  assert.equal(isKind("__proto__"), false);
  const body = linkExecution({ containers: [{ name: "w", image: "img@sha256:1", env: [{ name: "A", value: "1" }] }] }, "investments");
  assert.deepEqual(body.containers[0].args, ["link", "investments"]);
  assert.equal(body.containers[0].image, "img@sha256:1");
  assert.equal(validJobId("/subscriptions/00000000-0000-0000-0000-000000000001/resourceGroups/rg-example/providers/Microsoft.App/jobs/atlas-finance-sync"), true);
  assert.equal(validJobId("https://evil.example/x"), false);
});

test("hosted mode fails closed on missing deployment configuration", () => {
  assert.throws(() => validateConfig({ mode: "azure" }));
  assert.throws(() => validateConfig({ ...config, proxy: undefined }));
});

test("local preview accepts only loopback hostnames, not suffix lookalikes", () => {
  for (const host of ["localhost:3000", "127.0.0.1:3000"]) {
    assert.equal(authorized(new Headers({ host }), { mode: "local" }), true);
  }
  for (const host of ["localhost.attacker.example", "example.com", "127.0.0.1.attacker.example"]) {
    assert.equal(authorized(new Headers({ host }), { mode: "local" }), false);
  }
});

const report = {
  version: 1, html: "<html><body>Finance</body></html>",
  generated_at: "2026-10-01T12:00:00+00:00", oldest_fetch: "2026-10-01T11:00:00+00:00",
  failed_connections: 0, connection_count: 7, manual_accounts: 11
};

test("publication contract and freshness distinguish absent, failed, and stale data", () => {
  const parsed = parseReport(report);
  assert.equal(freshness(parsed, Date.parse("2026-10-01T13:00:00Z")), "Updated");
  assert.equal(freshness(parsed, Date.parse("2026-10-01T15:00:00Z")), "Stale");
  assert.equal(freshness({ ...parsed, failed_connections: 1 }), "Needs attention");
  assert.equal(freshness({ ...parsed, job_error: "AzureError" }), "Needs attention");
  assert.equal(freshness({ ...parsed, oldest_fetch: null }), "Unknown freshness");
  assert.equal(freshness(null), "Not published");
  assert.throws(() => parseReport({ ...report, connection_count: -1 }));
  assert.throws(() => parseReport({ ...report, generated_at: "bad" }));
  assert.throws(() => parseReport({ ...report, generated_at: "2026-10-01T12:00:00" }));
  assert.throws(() => parseReport({ ...report, html: null }));
});

test("native finance uses nonce-protected scripts and forbids all frames", () => {
  const policy = sitePolicy("nonce-a", false);
  assert.match(policy, /script-src 'self' 'nonce-nonce-a' 'strict-dynamic'/);
  assert.match(policy, /connect-src 'self'/);
  assert.match(policy, /frame-src 'none'/);
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(policy, /unsafe-eval/);
  assert.notEqual(policy, sitePolicy("nonce-b", false));
});

test("publication cache downloads only when the ETag changes", async () => {
  const { BlobCache } = await import("../lib/blob-cache");
  const cache = new BlobCache();
  let etag: string | null = "v1", downloads = 0;
  const source = { etag: async () => etag, download: async () => ({ etag: etag!, text: `body-${++downloads}` }) };
  assert.equal((await cache.read("finance.json", source))?.text, "body-1");
  assert.equal((await cache.read("finance.json", source))?.text, "body-1");
  etag = "v2";
  assert.equal((await cache.read("finance.json", source))?.text, "body-2");
  etag = null;
  assert.equal(await cache.read("finance.json", source), null);
  etag = "v2";
  assert.equal((await cache.read("finance.json", source))?.text, "body-3");
  assert.equal(downloads, 3);
});

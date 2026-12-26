export type AuthConfig = {
  mode: "local" | "azure";
  tenant?: string;
  owner?: string;
  proxy?: string;
  /** Google `sub` of the owner; optional second sign-in method. */
  googleSubject?: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const googleId = /^\d{1,64}$/;
const subjectClaims = ["sub", "http://schemas.xmlsoap.org/ws/2005/05/identity/claims/nameidentifier"];

type Principal = { provider: string; claim: (names: string[]) => string | undefined };

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateConfig(config: AuthConfig): void {
  if (config.mode === "local") return;
  if (config.mode !== "azure" || !uuid.test(config.tenant ?? "") ||
      !uuid.test(config.owner ?? "") || config.proxy !== "container-apps-easy-auth" ||
      (config.googleSubject !== undefined && !googleId.test(config.googleSubject))) {
    throw new Error("Hosted Atlas requires an explicit tenant, owner and Easy Auth proxy");
  }
}

// Only meaningful behind Easy Auth, which validates the sign-in and replaces this header.
function principal(headers: Pick<Headers, "get">): Principal | null {
  const encoded = headers.get("x-ms-client-principal");
  if (!encoded || encoded.length > 32768 ||
      !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 !== 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(atob(encoded));
  } catch {
    return null;
  }
  if (!record(parsed) || typeof parsed.auth_typ !== "string" || !Array.isArray(parsed.claims)) return null;
  const claims = parsed.claims;
  if (!claims.every(c => record(c) && typeof c.typ === "string" && typeof c.val === "string")) return null;
  return {
    provider: parsed.auth_typ,
    claim(names) {
      const values = new Set<string>();
      for (const c of claims as { typ: string; val: string }[]) {
        if (names.includes(c.typ)) values.add(c.val.toLowerCase());
      }
      return values.size === 1 ? values.values().next().value : undefined;
    }
  };
}

/** For the denial page: lets the owner discover their Google ID during setup. */
export function deniedGoogleSubject(headers: Pick<Headers, "get">): string | undefined {
  const p = principal(headers);
  const sub = p?.provider === "google" ? p.claim(subjectClaims) : undefined;
  return sub && googleId.test(sub) ? sub : undefined;
}

export function authorized(
  headers: Pick<Headers, "get">,
  config: AuthConfig
): boolean {
  validateConfig(config);
  if (config.mode === "local") {
    // Local mode must ALSO bind to loopback. Never expose it through a reverse proxy.
    return /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(headers.get("host") ?? "");
  }
  const p = principal(headers);
  if (!p) return false;
  if (p.provider === "google") {
    return config.googleSubject !== undefined && p.claim(subjectClaims) === config.googleSubject;
  }
  return p.provider === "aad" &&
    p.claim(["tid", "http://schemas.microsoft.com/identity/claims/tenantid"]) === config.tenant?.toLowerCase() &&
    p.claim(["oid", "http://schemas.microsoft.com/identity/claims/objectidentifier"]) === config.owner?.toLowerCase();
}

export function environmentConfig(): AuthConfig {
  const mode = process.env.ATLAS_MODE ?? "azure";
  if (mode !== "local" && mode !== "azure") throw new Error("Invalid Atlas mode");
  return {
    mode, tenant: process.env.ATLAS_TENANT_ID, owner: process.env.ATLAS_OWNER_OBJECT_ID,
    proxy: process.env.ATLAS_AUTH_PROXY,
    googleSubject: process.env.ATLAS_GOOGLE_SUBJECT || undefined
  };
}

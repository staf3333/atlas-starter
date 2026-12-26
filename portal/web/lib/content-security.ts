export function sitePolicy(nonce: string, development: boolean): string {
  return `default-src 'self'; script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}; ` +
    `style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'${development ? " ws://127.0.0.1:* ws://localhost:*" : ""}; ` +
    "frame-src 'none'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'";
}

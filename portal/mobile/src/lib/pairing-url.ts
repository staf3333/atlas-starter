/** Pulls the pairing code out of `atlas://auth?code=...`, ignoring anything else. */
export function pairingCodeFrom(url: string): string | null {
  const match = /^atlas:\/\/auth\/?\?(.*)$/.exec(url);
  return match ? new URLSearchParams(match[1]).get("code") : null;
}

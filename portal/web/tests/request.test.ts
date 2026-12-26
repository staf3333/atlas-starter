import test from "node:test";
import assert from "node:assert/strict";
import { readBoundedBody, sameOrigin } from "../lib/request";

const req = (h: Record<string, string>) => ({ headers: new Headers({ host: "atlas.example", ...h }) });

test("sameOrigin accepts the matching Origin", () => {
  assert.equal(sameOrigin(req({ origin: "https://atlas.example" })), true);
});

test("sameOrigin rejects a foreign Origin even if fetch-site claims same-origin", () => {
  assert.equal(sameOrigin(req({ origin: "https://evil.example", "sec-fetch-site": "same-origin" })), false);
});

test("sameOrigin falls back to Sec-Fetch-Site when Origin is missing or null", () => {
  assert.equal(sameOrigin(req({ origin: "null", "sec-fetch-site": "same-origin" })), true);
  assert.equal(sameOrigin(req({ "sec-fetch-site": "same-origin" })), true);
  assert.equal(sameOrigin(req({ origin: "null", "sec-fetch-site": "cross-site" })), false);
  assert.equal(sameOrigin(req({})), false);
});

test("readBoundedBody stops at the limit even when a streamed body declares no length", async () => {
  const read = (chunks: string[]) => readBoundedBody(new Request("https://atlas.example", {
    method: "POST", duplex: "half",
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      }
    })
  } as RequestInit), 8);
  assert.equal(new TextDecoder().decode(await read(["1234", "5678"]) as Uint8Array), "12345678");
  assert.equal(await read(["1234", "56789"]), "too-large");
});

import assert from "node:assert/strict";

import { AUTH_VERSION } from "./public-constants";
import { signValue } from "./crypto";
import { issueSessionToken, readSessionToken } from "./token";

async function main(): Promise<void> {
  const future = Date.now() + 60_000;
  const current = await issueSessionToken(4);
  assert.equal(await readSessionToken(current, 4), true);
  assert.equal(await readSessionToken(current, 5), false);
  assert.equal(await readSessionToken(current, 0), false);

  const legacy = await signValue(`ok.${AUTH_VERSION}.${future}`);
  assert.equal(await readSessionToken(legacy, 0), true);
  assert.equal(await readSessionToken(legacy, 1), false);

  const expired = await signValue(`ok.${AUTH_VERSION}.${Date.now() - 1_000}.4`);
  assert.equal(await readSessionToken(expired, 4), false);

  const otherVersion = await signValue(`ok.10.${future}.4`);
  assert.equal(await readSessionToken(otherVersion, 4), false);

  console.log("session epoch checks passed");
}

void main();

import test from "node:test";
import assert from "node:assert/strict";
import { dbHint, backoffMs } from "../utils/dbRetry.ts";

test("hint explains a replica-set mismatch", () => {
  const h = dbHint(new Error("Server selection timed out after 10000 ms"), "mongodb://u:p@mongo:27017/estore?replicaSet=rs0");
  assert.match(h, /replica set/i);
});
test("no replica-set hint for a plain URI timeout", () => {
  assert.equal(dbHint(new Error("Server selection timed out after 10000 ms"), "mongodb://mongo:27017/estore"), "");
});
test("hint for refused connection and bad password", () => {
  assert.match(dbHint(new Error("connect ECONNREFUSED 1.2.3.4:27017")), /container/);
  assert.match(dbHint(new Error("Authentication failed.")), /password/);
});
test("backoff grows then caps", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 9].map(backoffMs), [2000, 4000, 8000, 15000, 15000, 15000]);
});

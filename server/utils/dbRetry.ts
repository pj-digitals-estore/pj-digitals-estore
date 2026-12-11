/** A readable hint for the most common reason the database can't be reached. */
export function dbHint(err: any, uri = ""): string {
  const msg = String(err?.message || err || "");
  const wantsReplSet = /[?&]replicaSet=/.test(uri);
  if (/ReplicaSetNoPrimary|no primary/i.test(msg) || (wantsReplSet && /Server selection timed out/i.test(msg))) {
    return "MONGODB_URI asks for a replica set, but Mongo has no primary. Check that the mongo container is running with --replSet (docker compose must use docker-compose.replset.yml), or remove replicaSet= from the URI.";
  }
  if (/Authentication failed|auth/i.test(msg)) return "Mongo rejected the username or password in MONGODB_URI.";
  if (/ENOTFOUND|ECONNREFUSED/i.test(msg)) return "Mongo is not reachable at the host in MONGODB_URI. Is the mongo container up?";
  return "";
}

/** Wait times (ms) between attempts: 2s, 4s, 8s, 15s, then 15s each. */
export function backoffMs(attempt: number): number {
  return Math.min(2000 * 2 ** (attempt - 1), 15000);
}

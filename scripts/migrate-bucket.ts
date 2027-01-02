/**
 * Migrates production R2 objects from the legacy flat key format to the
 * per-user prefixed format produced by `getDrawingObjectKeys`:
 *
 *   {drawingId}                 -> {userId}/drawings/{drawingId}/drawing.json
 *   {drawingId}-thumbnail       -> {userId}/drawings/{drawingId}/thumbnail.png
 *   {drawingId}-asset-{assetId} -> {userId}/drawings/{drawingId}/assets/{assetId}
 *
 * Usage:
 *   pnpm bucket:migrate            dry run: print the plan, change nothing
 *   pnpm bucket:migrate --copy     server-side copy legacy objects to their new keys
 *   pnpm bucket:migrate --delete   copy, then delete each legacy object once its copy is verified
 *
 * Safe to re-run. A destination is only (re)written when the legacy object is
 * newer than it, so edits saved under the new keys are never overwritten.
 */
import { AwsClient } from "aws4fetch";
import { inArray } from "drizzle-orm";
import { createDb } from "@/db";
import { Drawing } from "@/db/schema";
import baseEnv from "@/envs-runtime";
import { getDrawingObjectKeys } from "@/lib/bucket";

// Legacy keys only ever existed in production, so always target prod keys/DB
// regardless of what NODE_ENV is set to in .dev.vars.
const env = { ...baseEnv, NODE_ENV: "production" as const };

const args = new Set(process.argv.slice(2));
const shouldDelete = args.has("--delete");
const shouldCopy = shouldDelete || args.has("--copy");
const CONCURRENCY = 8;

// ---------------------------------------------------------------------------
// R2 (S3 API)
// ---------------------------------------------------------------------------

const r2 = new AwsClient({
  service: "s3",
  region: "auto",
  accessKeyId: env.R2_ACCESS_KEY_ID,
  secretAccessKey: env.R2_SECRET_ACCESS_KEY,
});

const bucketUrl = `https://${env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET_NAME}`;
const encodeKey = (key: string) =>
  key.split("/").map(encodeURIComponent).join("/");
const objectUrl = (key: string) => `${bucketUrl}/${encodeKey(key)}`;

type ObjectInfo = {
  key: string;
  etag: string;
  size: number;
  lastModified: number;
};

async function s3(url: string, init?: RequestInit) {
  const res = await r2.fetch(url, init);
  if (!res.ok) {
    const method = init?.method ?? "GET";
    throw new Error(`${method} ${url} failed: ${res.status} ${await res.text()}`);
  }
  return res;
}

const XML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
};
const decodeXml = (s: string) =>
  s.replace(/&(amp|lt|gt|quot|apos);/g, (m) => XML_ENTITIES[m]);
const xmlTag = (xml: string, name: string) =>
  new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(xml)?.[1];
const normalizeEtag = (etag: string) => etag.replaceAll('"', "");

async function listAllObjects(): Promise<ObjectInfo[]> {
  const objects: ObjectInfo[] = [];
  let continuationToken: string | undefined;

  do {
    const url = new URL(bucketUrl);
    url.searchParams.set("list-type", "2");
    url.searchParams.set("max-keys", "1000");
    if (continuationToken) {
      url.searchParams.set("continuation-token", continuationToken);
    }

    const xml = await (await s3(url.toString())).text();
    for (const [, contents] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      objects.push({
        key: decodeXml(xmlTag(contents, "Key") ?? ""),
        etag: normalizeEtag(decodeXml(xmlTag(contents, "ETag") ?? "")),
        size: Number(xmlTag(contents, "Size")),
        lastModified: Date.parse(xmlTag(contents, "LastModified") ?? ""),
      });
    }

    const token = xmlTag(xml, "NextContinuationToken");
    continuationToken =
      xmlTag(xml, "IsTruncated") === "true" && token
        ? decodeXml(token)
        : undefined;
  } while (continuationToken);

  return objects;
}

async function headObject(key: string) {
  const res = await r2.fetch(objectUrl(key), { method: "HEAD" });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HEAD ${key} failed: ${res.status}`);
  return {
    etag: normalizeEtag(res.headers.get("etag") ?? ""),
    size: Number(res.headers.get("content-length")),
  };
}

async function copyObject(sourceKey: string, destKey: string) {
  // Server-side copy; content-type and custom metadata are carried over.
  await s3(objectUrl(destKey), {
    method: "PUT",
    headers: {
      "x-amz-copy-source": `/${env.R2_BUCKET_NAME}/${encodeKey(sourceKey)}`,
    },
  });
}

async function deleteObject(key: string) {
  await s3(objectUrl(key), { method: "DELETE" });
}

// ---------------------------------------------------------------------------
// Key mapping
// ---------------------------------------------------------------------------

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LEGACY_KEY = new RegExp(`^(${UUID})(?:(-thumbnail)|-asset-(.+))?$`);

type LegacyObject = {
  object: ObjectInfo;
  drawingId: string;
  toNewKey: (userId: string) => string;
};

function parseLegacyKey(object: ObjectInfo): LegacyObject | null {
  const match = LEGACY_KEY.exec(object.key);
  if (!match) return null;

  const [, drawingId, thumbnail, assetId] = match;
  return {
    object,
    drawingId,
    toNewKey: (userId) => {
      const keys = getDrawingObjectKeys({ drawingId, userId, env });
      if (assetId) return keys.assets(assetId);
      if (thumbnail) return keys.thumbnail;
      return keys.json;
    },
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function runPool<T>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<void>,
) {
  let next = 0;
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (next < items.length) await fn(items[next++]);
    },
  );
  await Promise.all(workers);
}

async function main() {
  const mode = shouldDelete ? "COPY + DELETE" : shouldCopy ? "COPY" : "DRY RUN";
  console.log(`Mode: ${mode}`);
  console.log(`Bucket: ${env.R2_BUCKET_NAME}\n`);

  const objects = await listAllObjects();
  const objectsByKey = new Map(objects.map((o) => [o.key, o]));

  // Anything containing "/" is already in the new format (prod or dev).
  const flatObjects = objects.filter((o) => !o.key.includes("/"));
  const legacy: LegacyObject[] = [];
  const unrecognized: string[] = [];
  for (const object of flatObjects) {
    const parsed = parseLegacyKey(object);
    if (parsed) legacy.push(parsed);
    else unrecognized.push(object.key);
  }

  const drawingIds = [...new Set(legacy.map((l) => l.drawingId))];
  const db = createDb(env);
  const rows = drawingIds.length
    ? await db
        .select({ id: Drawing.id, userId: Drawing.userId })
        .from(Drawing)
        .where(inArray(Drawing.id, drawingIds))
    : [];
  db.$client.close();
  const ownerByDrawingId = new Map(rows.map((r) => [r.id, r.userId]));

  console.log(
    `Found ${objects.length} objects, ${legacy.length} legacy objects across ${drawingIds.length} drawings.\n`,
  );

  const stats = {
    toCopy: 0,
    copied: 0,
    alreadyMigrated: 0,
    deleted: 0,
    failed: 0,
  };
  const orphans = new Map<string, string[]>();

  await runPool(legacy, CONCURRENCY, async ({ object, drawingId, toNewKey }) => {
    const userId = ownerByDrawingId.get(drawingId);
    if (!userId) {
      orphans.set(drawingId, [...(orphans.get(drawingId) ?? []), object.key]);
      return;
    }

    const newKey = toNewKey(userId);
    const existing = objectsByKey.get(newKey);
    const isMigrated = !!existing && existing.lastModified >= object.lastModified;

    try {
      if (isMigrated) {
        stats.alreadyMigrated++;
        console.log(`✔ up to date  ${object.key} -> ${newKey}`);
      } else if (!shouldCopy) {
        stats.toCopy++;
        console.log(`→ would copy  ${object.key} -> ${newKey}`);
        return;
      } else {
        await copyObject(object.key, newKey);
        const copy = await headObject(newKey);
        const isMultipart = object.etag.includes("-");
        if (
          !copy ||
          copy.size !== object.size ||
          (!isMultipart && copy.etag !== object.etag)
        ) {
          throw new Error(`verification failed for ${newKey}`);
        }
        stats.copied++;
        console.log(`✔ copied      ${object.key} -> ${newKey}`);
      }

      if (shouldDelete) {
        await deleteObject(object.key);
        stats.deleted++;
        console.log(`✖ deleted     ${object.key}`);
      }
    } catch (error) {
      stats.failed++;
      console.error(`✘ failed      ${object.key}:`, error);
    }
  });

  if (orphans.size) {
    console.log(
      `\n⚠ ${orphans.size} drawing(s) have legacy objects but no row in the database (left untouched):`,
    );
    for (const [drawingId, keys] of orphans) {
      console.log(`  ${drawingId} (${keys.length} objects)`);
    }
  }

  if (unrecognized.length) {
    console.log(`\n⚠ Unrecognized keys (left untouched):`);
    for (const key of unrecognized) console.log(`  ${key}`);
  }

  console.log("\nSummary:", stats);
  if (!shouldCopy && stats.toCopy) {
    console.log("\nDry run only. Re-run with --copy or --delete to apply.");
  }
  if (stats.failed) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

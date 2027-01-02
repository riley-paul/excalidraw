import { AwsClient } from "aws4fetch";

type Args = {
  drawingId: string;
  userId: string;
  env: Env;
};

export function getDrawingObjectKeys({ userId, drawingId, env }: Args) {
  const isProd = env.NODE_ENV === "production";
  const prefix = [isProd ? undefined : "dev", userId, "drawings", drawingId]
    .filter(Boolean)
    .join("/");
  return {
    prefix,
    json: `${prefix}/drawing.json`,
    thumbnail: `${prefix}/thumbnail.png`,
    assets: (id: string) => `${prefix}/assets/${id}`,
  };
}

export async function getPreSignedUrl(
  env: Env,
  key: string,
  method: "GET" | "PUT" = "GET",
): Promise<string> {
  const r2 = new AwsClient({
    service: "s3",
    region: "auto",
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  });

  const urlString = `https://${env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET_NAME}/${key}`;
  const expireIn = method === "PUT" ? 300 : 3600;

  const url = new URL(urlString);
  url.searchParams.set("X-Amz-Expires", expireIn.toString());

  const signed = await r2.sign(new Request(url, { method }), {
    aws: { signQuery: true },
  });

  return signed.url;
}

function normalizePrefix(folder: string): string {
  const trimmed = folder.replace(/^\/+|\/+$/g, "");
  return trimmed ? `${trimmed}/` : "";
}

export async function getFolderSize(
  bucket: R2Bucket,
  prefix: string,
): Promise<number> {
  const normalizedPrefix = normalizePrefix(prefix);

  let totalBytes = 0;
  let cursor: string | undefined;

  do {
    const listed = await bucket.list({
      prefix: normalizedPrefix,
      cursor,
    });

    for (const object of listed.objects) {
      totalBytes += object.size;
    }

    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  return totalBytes;
}

export async function copyFolder(
  bucket: R2Bucket,
  sourceFolder: string,
  targetFolder: string,
  concurrency = 6,
): Promise<number> {
  const srcPrefix = normalizePrefix(sourceFolder);
  const dstPrefix = normalizePrefix(targetFolder);

  if (!srcPrefix || srcPrefix === dstPrefix) {
    throw new Error(
      "Source and target folders must be non-empty and distinct.",
    );
  }

  // 1. Collect all keys across pages using `truncated` + `cursor`
  const keys: string[] = [];
  let cursor: string | undefined;

  do {
    const page = await bucket.list({ prefix: srcPrefix, cursor });
    for (const obj of page.objects) {
      keys.push(obj.key);
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);

  // 2. Copy in small parallel batches, swapping only the leading folder prefix
  for (let i = 0; i < keys.length; i += concurrency) {
    const batch = keys.slice(i, i + concurrency);

    await Promise.all(
      batch.map(async (srcKey) => {
        const relativeKey = srcKey.slice(srcPrefix.length);
        const dstKey = `${dstPrefix}${relativeKey}`;

        const obj = await bucket.get(srcKey);
        if (!obj) return; // Deleted between list() and get()

        await bucket.put(dstKey, obj.body, {
          httpMetadata: obj.httpMetadata,
          customMetadata: obj.customMetadata,
          storageClass: obj.storageClass,
        });
      }),
    );
  }

  return keys.length;
}

export async function deleteFolder(
  bucket: R2Bucket,
  prefix: string,
): Promise<number> {
  const normalizedPrefix = normalizePrefix(prefix);
  let cursor: string | undefined;
  let deleted = 0;

  do {
    const listed = await bucket.list({ prefix: normalizedPrefix, cursor });
    const keys = listed.objects.map((obj) => obj.key);
    if (keys.length > 0) {
      await bucket.delete(keys);
      deleted += keys.length;
    }
    cursor = listed.truncated ? listed.cursor : undefined;
  } while (cursor);

  return deleted;
}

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

export async function getFolderSize(
  bucket: R2Bucket,
  prefix: string,
): Promise<number> {
  // Ensure trailing slash so "folder" doesn't match "folder-2"
  const normalizedPrefix = prefix.endsWith("/") ? prefix : `${prefix}/`;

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

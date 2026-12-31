import { AwsClient } from "aws4fetch";

type DrawingObjectKeys = {
  json: string;
  thumbnail: string;
  assets: (id: string) => string;
};

type Args = {
  drawingId: string;
  userId: string;
  env: Env;
};

export function getDrawingObjectKeys({
  userId,
  drawingId,
  env,
}: Args): DrawingObjectKeys {
  const isProd = env.NODE_ENV === "production";

  if (isProd) {
    return {
      json: drawingId,
      thumbnail: `${drawingId}-thumbnail`,
      assets: (id: string) => `${drawingId}-asset-${id}`,
    };
  }

  const prefix = [isProd ? undefined : "dev", userId, "drawings", drawingId]
    .filter(Boolean)
    .join("/");
  return {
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

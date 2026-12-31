import { AwsClient } from "aws4fetch";

type DrawingFilenames = {
  json: string;
  thumbnail: string;
  image: (imageId: string) => string;
};
export const getDrawingFilenames = (drawingId: string): DrawingFilenames => {
  const prefix = `drawing/${drawingId}`;
  return {
    json: `${prefix}.json`,
    thumbnail: `${prefix}/thumbnail.png`,
    image: (imageId: string) => `${prefix}/image/${imageId}.png`,
  };
};

const getBucketName = (env: Env): string => {
  if (env.NODE_ENV === "production") return "excalidraw";
  return "excalidraw-dev";
};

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

  const bucketName = getBucketName(env);
  const urlString = `https://${env.CF_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucketName}/${key}`;
  const expireIn = method === "PUT" ? 300 : 3600;

  const url = new URL(urlString);
  url.searchParams.set("X-Amz-Expires", expireIn.toString());

  const signed = await r2.sign(new Request(url, { method }), {
    aws: { signQuery: true },
  });

  return signed.url;
}

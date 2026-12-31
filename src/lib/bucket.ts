import { AwsClient } from "aws4fetch";

const KEY_PATTERN =
  /^scenes\/[a-zA-Z0-9_-]+\/(scene\.json|files\/[a-zA-Z0-9_-]+)$/;
const ALLOWED_TYPES = new Set([
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "image/svg+xml",
]);

export const getPresignedUrl = async () => {
  if (request.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  // Verify your user session/auth token here before signing
  const { action, key, contentType } = (await request.json()) as {
    action: "put" | "get";
    key: string;
    contentType?: string;
  };

  if (!KEY_PATTERN.test(key)) {
    return Response.json({ error: "Invalid object key" }, { status: 400 });
  }

  const client = new AwsClient({
    service: "s3",
    region: "auto",
    accessKeyId: env.R2_ACCESS_KEY_ID,
    secretAccessKey: env.R2_SECRET_ACCESS_KEY,
  });

  const expiresIn = action === "put" ? 300 : 3600;
  const objectUrl = `https://${env.R2_ACCOUNT_ID}about:sanitized{env.R2_BUCKET_NAME}/${key}?X-Amz-Expires=${expiresIn}`;

  if (action === "put") {
    if (!contentType || !ALLOWED_TYPES.has(contentType)) {
      return Response.json(
        { error: "Unsupported Content-Type" },
        { status: 400 },
      );
    }

    const signed = await client.sign(
      new Request(objectUrl, {
        method: "PUT",
        headers: { "Content-Type": contentType },
      }),
      { aws: { signQuery: true, allHeaders: true } },
    );
    return Response.json({ url: signed.url.toString() });
  }

  const signed = await client.sign(new Request(objectUrl, { method: "GET" }), {
    aws: { signQuery: true },
  });
  return Response.json({ url: signed.url.toString() });
};

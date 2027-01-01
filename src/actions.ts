import { z } from "astro/zod";
import {
  ActionError,
  defineAction,
  type ActionAPIContext,
} from "astro:actions";
import { createDb } from "./db";
import * as tables from "./db/schema";
import { and, eq } from "drizzle-orm";
import { exceedsStorageLimit } from "./lib/utils";
import { getDrawingObjectKeys, getPreSignedUrl } from "./lib/bucket";

const ensureAuthorized = (c: ActionAPIContext) => {
  const user = c.locals.user;
  if (!user) {
    throw new ActionError({
      code: "UNAUTHORIZED",
      message: "User is not authorized.",
    });
  }
  return user.id;
};

const ensureDrawingAccess = async (drawingId: string, c: ActionAPIContext) => {
  const db = createDb(c.locals.env);
  const userId = ensureAuthorized(c);

  const [drawing] = await db
    .select()
    .from(tables.Drawing)
    .where(
      and(eq(tables.Drawing.userId, userId), eq(tables.Drawing.id, drawingId)),
    );

  if (!drawing) {
    throw new ActionError({
      code: "NOT_FOUND",
      message: `Drawing with id ${drawingId} not found.`,
    });
  }

  return drawing;
};

const requestDrawingUpload = defineAction({
  input: z.object({
    drawingId: z.string(),
    fileIds: z.string().array(),
    fileSize: z.number(),
  }),
  handler: async ({ drawingId, fileIds, fileSize }, c) => {
    const userId = ensureAuthorized(c);
    await ensureDrawingAccess(drawingId, c);

    const storageExceeded = await exceedsStorageLimit(
      { env: c.locals.env, userId },
      { id: drawingId, fileSize },
    );

    if (storageExceeded) {
      throw new ActionError({
        code: "CONTENT_TOO_LARGE",
        message: "Saving this drawing would exceed your storage limit.",
      });
    }

    const keys = getDrawingObjectKeys({ drawingId, userId, env: c.locals.env });

    const [jsonUrl, thumbnailUrl, ...assetUrls] = await Promise.all([
      getPreSignedUrl(c.locals.env, keys.json, "PUT"),
      getPreSignedUrl(c.locals.env, keys.thumbnail, "PUT"),
      ...fileIds.map((fileId) =>
        getPreSignedUrl(c.locals.env, keys.assets(fileId), "PUT"),
      ),
    ]);

    const fileUrls = Object.fromEntries(
      fileIds.map((fileId, index) => [fileId, assetUrls[index]]),
    );

    return { jsonUrl, thumbnailUrl, fileUrls };
  },
});

const registerDrawingUpload = defineAction({
  input: z.object({ drawingId: z.string(), fileSize: z.number() }),
  handler: async ({ drawingId, fileSize }, c) => {
    const db = createDb(c.locals.env);
    const userId = ensureAuthorized(c);

    const [updated] = await db
      .update(tables.Drawing)
      .set({ savedAt: new Date().toISOString(), fileSize })
      .where(
        and(
          eq(tables.Drawing.userId, userId),
          eq(tables.Drawing.id, drawingId),
        ),
      )
      .returning();

    const keys = getDrawingObjectKeys({ drawingId, userId, env: c.locals.env });
    const thumbnailUrl = await getPreSignedUrl(c.locals.env, keys.thumbnail);
    return { ...updated, thumbnailUrl };
  },
});

const getDrawingFileUrls = defineAction({
  input: z.object({ drawingId: z.string(), fileIds: z.string().array() }),
  handler: async ({ drawingId, fileIds }, c) => {
    const userId = ensureAuthorized(c);
    await ensureDrawingAccess(drawingId, c);

    const keys = getDrawingObjectKeys({ drawingId, userId, env: c.locals.env });
    const urls = await Promise.all(
      fileIds.map((fileId) =>
        getPreSignedUrl(c.locals.env, keys.assets(fileId)),
      ),
    );

    return Object.fromEntries(
      fileIds.map((fileId, index) => [fileId, urls[index]]),
    );
  },
});

export const server = {
  requestDrawingUpload,
  registerDrawingUpload,
  getDrawingFileUrls,
};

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

const saveDrawing = defineAction({
  input: z.object({
    drawingId: z.string(),
    content: z.file(),
    thumbnail: z.file(),
  }),
  accept: "form",
  handler: async ({ drawingId, content, thumbnail }, c) => {
    const db = createDb(c.locals.env);
    const userId = ensureAuthorized(c);
    const bucket = c.locals.env.R2_BUCKET;

    await ensureDrawingAccess(drawingId, c);

    const storageExceeded = await exceedsStorageLimit(
      { env: c.locals.env, userId },
      { id: drawingId, fileSize: content.size },
    );

    if (storageExceeded) {
      throw new ActionError({
        code: "CONTENT_TOO_LARGE",
        message: "Saving this drawing would exceed your storage limit.",
      });
    }

    const keys = getDrawingObjectKeys({ drawingId, userId, env: c.locals.env });

    await Promise.all([
      bucket.put(keys.json, content),
      bucket.put(keys.thumbnail, thumbnail),
    ]);

    const [updated] = await db
      .update(tables.Drawing)
      .set({ savedAt: new Date().toISOString(), fileSize: content.size })
      .where(
        and(
          eq(tables.Drawing.userId, userId),
          eq(tables.Drawing.id, drawingId),
        ),
      )
      .returning();

    return updated;
  },
});

const requestDrawingUpload = defineAction({
  input: z.object({ drawingId: z.string(), fileSize: z.number() }),
  handler: async ({ drawingId, fileSize }, c) => {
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

    const jsonUrl = await getPreSignedUrl(c.locals.env, keys.json, "PUT");
    const thumbnailUrl = await getPreSignedUrl(
      c.locals.env,
      keys.thumbnail,
      "PUT",
    );

    return { jsonUrl, thumbnailUrl };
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

export const server = {
  saveDrawing,
  requestDrawingUpload,
  registerDrawingUpload,
};

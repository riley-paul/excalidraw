import { createDb } from "@/db";
import { builder } from "./gql-builder";
import * as table from "@/db/schema";
import { eq, sum } from "drizzle-orm";
import { getDrawingObjectKeys, getPreSignedUrl } from "@/lib/bucket";

builder.drizzleObject("User", {
  name: "UserObjectType",
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    email: t.exposeString("email"),
    avatarUrl: t.exposeString("avatarUrl", { nullable: true }),
    storageLimit: t.exposeInt("storageLimit"),
    storageUsed: t.field({
      type: "Int",
      resolve: async (user, _, ctx) => {
        const db = createDb(ctx.env);
        const [{ storageUsed }] = await db
          .select({ storageUsed: sum(table.Drawing.fileSize) })
          .from(table.Drawing)
          .where(eq(table.Drawing.userId, user.id));
        return Number(storageUsed);
      },
    }),
  }),
});

const DrawingAsset = builder
  .objectRef<{ id: string; url: string }>("StringEntry")
  .implement({
    fields: (t) => ({
      id: t.exposeString("id"),
      url: t.exposeString("url"),
    }),
  });

builder.drizzleObject("Drawing", {
  name: "DrawingObjectType",
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    parentFolderId: t.exposeID("parentFolderId", { nullable: true }),
    fileSize: t.exposeInt("fileSize", { nullable: true }),
    savedAt: t.exposeString("savedAt", { nullable: true }),
    updatedAt: t.exposeString("updatedAt"),
    content: t.field({
      type: "String",
      nullable: true,
      resolve: async (drawing, _, ctx) => {
        const bucket = ctx.env.R2_BUCKET;
        const keys = getDrawingObjectKeys({ drawingId: drawing.id, ...ctx });
        const content = await bucket.get(keys.json);
        return content ? await content.text() : null;
      },
    }),
    thumbnailUrl: t.field({
      type: "String",
      resolve: async (drawing, _, ctx) => {
        const keys = getDrawingObjectKeys({ drawingId: drawing.id, ...ctx });
        return getPreSignedUrl(ctx.env, keys.thumbnail);
      },
    }),
    uploadedAssets: t.field({
      type: [DrawingAsset],
      resolve: async (drawing, _, ctx) => {
        const bucket = ctx.env.R2_BUCKET;
        const keys = getDrawingObjectKeys({ drawingId: drawing.id, ...ctx });
        const assets = await bucket.list({ prefix: `${keys.prefix}/assets/` });
        const assetKeys = assets.objects.map((obj) => obj.key);
        const assetUrls = await Promise.all(
          assetKeys.map((key) => getPreSignedUrl(ctx.env, key)),
        );
        return assetKeys.map((key, index) => ({
          id: key.split("/").pop() || "",
          url: assetUrls[index],
        }));
      },
    }),
  }),
});

builder.drizzleObject("Folder", {
  name: "FolderObjectType",
  fields: (t) => ({
    id: t.exposeID("id"),
    name: t.exposeString("name"),
    parentFolderId: t.exposeID("parentFolderId", { nullable: true }),
  }),
});

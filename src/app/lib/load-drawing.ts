import type { ApolloClient } from "@apollo/client";
import { GetDrawingDocument } from "../gql.gen";
import { restore } from "@excalidraw/excalidraw";
import type { RestoredDataState } from "@excalidraw/excalidraw/data/restore";
import type {
  ExcalidrawElement,
  FileId,
} from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, DataURL } from "@excalidraw/excalidraw/types";
import { actions } from "astro:actions";

type LoadDrawingArgs = {
  drawingId: string;
  client: ApolloClient;
};

export async function loadDrawing({
  drawingId,
  client,
}: LoadDrawingArgs): Promise<RestoredDataState> {
  const { data: { drawing } = {} } = await client.query({
    query: GetDrawingDocument,
    variables: { drawingId },
  });

  if (!drawing) throw new Error("Drawing not found");
  return restore(JSON.parse(drawing.content ?? "{}"), null, null);
}

const blobToDataURL = (blob: Blob) =>
  new Promise<DataURL>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as DataURL);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

type LoadDrawingFilesArgs = {
  drawingId: string;
  elements: readonly ExcalidrawElement[];
  onFile: (file: BinaryFileData) => void;
};

/**
 * Drawings are saved without their binary files, so image data has to be
 * fetched separately. Each file is reported via `onFile` as soon as it loads
 * so images can appear progressively.
 */
export async function loadDrawingFiles({
  drawingId,
  elements,
  onFile,
}: LoadDrawingFilesArgs) {
  const fileIds = [
    ...new Set(
      elements.flatMap((el) =>
        !el.isDeleted && el.type === "image" && el.fileId ? [el.fileId] : [],
      ),
    ),
  ];
  if (fileIds.length === 0) return;

  const urls = await actions.getDrawingFileUrls.orThrow({ drawingId, fileIds });

  const results = await Promise.allSettled(
    fileIds.map(async (id) => {
      const url = urls[id];
      if (!url) throw new Error(`No URL for file ${id}`);

      const res = await fetch(url);
      if (!res.ok) throw new Error(`Failed to fetch file ${id}: ${res.status}`);

      const blob = await res.blob();
      onFile({
        id,
        mimeType: blob.type as BinaryFileData["mimeType"],
        dataURL: await blobToDataURL(blob),
        created: Date.now(),
      });
    }),
  );

  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((f) => f.reason),
      `Failed to load ${failures.length} of ${fileIds.length} images`,
    );
  }
}

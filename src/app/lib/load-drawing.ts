import type { ApolloClient } from "@apollo/client";
import { GetDrawingDocument } from "../gql.gen";
import { restore } from "@excalidraw/excalidraw";
import type { RestoredDataState } from "@excalidraw/excalidraw/data/restore";

type LoadDrawingArgs = {
  drawingId: string;
  client: ApolloClient;
};

export default async function loadDrawing({
  drawingId,
  client,
}: LoadDrawingArgs): Promise<RestoredDataState> {
  const { data: { drawing } = {} } = await client.query({
    query: GetDrawingDocument,
    variables: { drawingId },
    fetchPolicy: "network-only",
  });

  if (!drawing) throw new Error("Drawing not found");

  const res = await fetch(drawing.jsonUrl);
  if (!res.ok) return restore({}, null, null);

  const content: any = await res.json();
  return restore(content ?? {}, null, null);
}

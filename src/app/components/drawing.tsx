import { Excalidraw, Footer, restore } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEffect, useState } from "react";
import { useDocumentTitle } from "usehooks-ts";
import { Button, Spinner, Text } from "@radix-ui/themes";
import RadixProvider from "@/app/components/ui/radix-provider";
import { SaveIcon } from "lucide-react";
import useFileTree from "@/app/hooks/use-file-tree";
import { useHotkey } from "@tanstack/react-hotkeys";
import useIsDirtyWorker from "../hooks/use-is-dirty-worker";
import { cn } from "@/app/lib/utils";
import { useBlocker } from "@tanstack/react-router";
import { ignoreDirtyAtom, jotaiStore } from "@/app/lib/store";
import { GetDrawingDocument } from "../gql.gen";
import { useApolloClient, useSuspenseQuery } from "@apollo/client/react";
import { toast } from "sonner";
import saveDrawing from "../lib/save-drawing";

type Props = { drawingId: string };

const Drawing: React.FC<Props> = ({ drawingId }) => {
  const apolloClient = useApolloClient();
  const { data: { drawing } = {} } = useSuspenseQuery(GetDrawingDocument, {
    variables: { drawingId },
  });

  if (!drawing) throw new Error("Drawing not found");

  const { name, parentFolderId } = drawing;

  const { openFolder } = useFileTree();

  // State
  const [isSaving, setIsSaving] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [excalidrawAPI, setExcalidrawAPI] =
    useState<ExcalidrawImperativeAPI | null>(null);

  // Effects
  useDocumentTitle(name);
  useEffect(() => {
    if (!parentFolderId) return;
    openFolder(parentFolderId);
  }, []);

  const { isDirty, markAsClean } = useIsDirtyWorker({ excalidrawAPI });

  const handleSave = async () => {
    if (!excalidrawAPI) return;
    setIsSaving(true);
    try {
      await saveDrawing({
        drawingId,
        api: excalidrawAPI,
        cache: apolloClient.cache,
      });
      toast.success("Drawing saved successfully");
      markAsClean();
    } catch (e) {
      console.error("Error saving drawing:", e);
      toast.error("Could not save drawing", {
        description: e instanceof Error ? e.message : undefined,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const loadInitialData = async () => {
    setIsLoading(true);
    const { data: { drawing } = {} } = await apolloClient.query({
      query: GetDrawingDocument,
      variables: { drawingId },
      fetchPolicy: "network-only",
    });
    if (!drawing) throw new Error("Drawing content not found");

    try {
      const res = await fetch(drawing.jsonUrl);
      if (!res.ok) throw new Error("Could not fetch drawing content");
      const content = await res.json();
      return restore(content as any, null, null);
    } catch (e) {
      console.error("Error loading drawing:", e);
      toast.error("Could not load drawing", {
        description: e instanceof Error ? e.message : undefined,
      });
      return { elements: [], appState: {} };
    } finally {
      markAsClean();
      setIsLoading(false);
    }
  };

  // useInterval(handleSave, isDirty ? null : 1_000 * 60 * 2);

  useBlocker({
    shouldBlockFn: () => {
      const shouldBlock = isDirty && !jotaiStore.get(ignoreDirtyAtom);
      if (!shouldBlock) return false;
      return !confirm("You have unsaved changes. Do you really want to leave?");
    },
    enableBeforeUnload: () => isDirty && !jotaiStore.get(ignoreDirtyAtom),
  });

  useHotkey("Mod+S", handleSave);

  return (
    <Excalidraw
      key={drawingId}
      initialData={loadInitialData}
      excalidrawAPI={setExcalidrawAPI}
    >
      <Footer>
        <RadixProvider appearance="light">
          {!isLoading && (
            <div className="ml-3 flex items-center gap-3">
              <Button
                onClick={handleSave}
                variant={isDirty ? "solid" : "surface"}
                className="h-9!"
                disabled={isSaving}
              >
                <Spinner loading={isSaving}>
                  <SaveIcon className="size-4" />
                </Spinner>
                Save
              </Button>
              <span className="flex items-center gap-1.5">
                <div
                  className={cn(
                    "size-2 rounded-full",
                    isDirty ? "bg-amber-9" : "bg-green-9",
                  )}
                />
                <Text size="2" color="gray">
                  {isDirty ? "Unsaved changes" : "All changes saved"}
                </Text>
              </span>
            </div>
          )}
        </RadixProvider>
      </Footer>
    </Excalidraw>
  );
};

export default Drawing;

import React from "react";
import Empty from "../ui/empty";
import { Spinner } from "@radix-ui/themes";

const LoadingScreen: React.FC = () => {
  return (
    <Empty.Root className="h-screen w-full flex-1 flex-col items-center justify-center">
      <Empty.Media>
        <Spinner size="3" />
      </Empty.Media>
    </Empty.Root>
  );
};

export default LoadingScreen;

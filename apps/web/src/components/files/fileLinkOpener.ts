import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { createContext } from "react";

import { type FileRevealDetail, useRightPanelStore } from "../../rightPanelStore";

type FileLinkOpener = (
  threadRef: ScopedThreadRef,
  relativePath: string,
  line: number | undefined,
  detail?: FileRevealDetail,
) => void;

/** The side panel, unless the surface hosts the file dialog: a link elsewhere would open nothing. */
export const FileLinkOpenerContext = createContext<FileLinkOpener>(
  (threadRef, relativePath, line, detail) =>
    detail
      ? useRightPanelStore.getState().openFile(threadRef, relativePath, line, undefined, detail)
      : useRightPanelStore.getState().openFile(threadRef, relativePath, line),
);

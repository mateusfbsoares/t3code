import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

const { startScratchThread, scratchEnvironmentId } = vi.hoisted(() => ({
  startScratchThread: vi.fn(async () => {}),
  scratchEnvironmentId: vi.fn(),
}));
vi.mock(import("../../hooks/useScratchProject"), async (importOriginal) => ({
  ...(await importOriginal()),
  useScratchProject: (() => ({ scratchEnvironmentId, startScratchThread })) as never,
}));

import { render } from "../../../test/render";
import { NewThreadButton } from "./NewThreadButton";

const environmentId = EnvironmentId.make("environment");

it("starts a new thread without a project", async () => {
  scratchEnvironmentId.mockReturnValue(environmentId);
  await using screen = await render(<NewThreadButton environmentId={environmentId} />);
  await screen.getByRole("button", { name: "New thread without project" }).click();
  expect(startScratchThread).toHaveBeenCalledWith(environmentId);
});

it("is hidden when no environment offers threads without a project", async () => {
  scratchEnvironmentId.mockReturnValue(null);
  await using screen = await render(<NewThreadButton environmentId={environmentId} />);
  await expect.element(screen.getByRole("button", { name: "New thread without project" })).not.toBeInTheDocument();
});

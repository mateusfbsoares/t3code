import { createFileRoute } from "@tanstack/react-router";
import { PatchesSettingsPanel } from "../components/settings/PatchesSettingsPanel";

export const Route = createFileRoute("/_chat/settings/patches")({
  component: PatchesSettingsPanel,
});

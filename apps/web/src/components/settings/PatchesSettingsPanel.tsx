import { RotateCcwIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import {
  DEFAULT_PATCH_SETTINGS,
  resetPatchSettings,
  updatePatchSettings,
  usePatchSettings,
} from "~/hooks/usePatchSettings";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import {
  SettingResetButton,
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

export function PatchesSettingsPanel() {
  const gt = useGT();
  const searchableSetting = useSearchableSetting();
  const settings = usePatchSettings();

  const hasChanges =
    settings.showPreviousThreadTitles !== DEFAULT_PATCH_SETTINGS.showPreviousThreadTitles ||
    settings.showThreadPreviewDetails !== DEFAULT_PATCH_SETTINGS.showThreadPreviewDetails;

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="patches-thread-previews"
        title={gt`Thread previews & titles`}
        description={gt`Configure local t3-patches behavior on this device.`}
        headerAction={
          hasChanges ? (
            <Button size="xs" variant="ghost" onClick={() => resetPatchSettings()}>
              <RotateCcwIcon className="size-3.5" />
              <span>
                <T>Reset defaults</T>
              </span>
            </Button>
          ) : null
        }
      >
        <SettingsRow
          {...searchableSetting("patch-show-previous-thread-titles")}
          devicePreference
          description={gt`Show past titles in the chat header title card and in sidebar thread hover previews.`}
          resetAction={
            settings.showPreviousThreadTitles !==
            DEFAULT_PATCH_SETTINGS.showPreviousThreadTitles ? (
              <SettingResetButton
                ariaLabel={gt`Reset Previous thread titles to default`}
                onClick={() =>
                  updatePatchSettings({
                    showPreviousThreadTitles: DEFAULT_PATCH_SETTINGS.showPreviousThreadTitles,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.showPreviousThreadTitles}
              onCheckedChange={(checked) =>
                updatePatchSettings({ showPreviousThreadTitles: Boolean(checked) })
              }
              aria-label={gt`Previous thread titles`}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("patch-show-thread-preview-details")}
          devicePreference
          description={gt`Show the top title and details section above the conversation in sidebar thread hover previews. Turn off to show only the conversation and composer.`}
          resetAction={
            settings.showThreadPreviewDetails !==
            DEFAULT_PATCH_SETTINGS.showThreadPreviewDetails ? (
              <SettingResetButton
                ariaLabel={gt`Reset Sidebar hover preview details to default`}
                onClick={() =>
                  updatePatchSettings({
                    showThreadPreviewDetails: DEFAULT_PATCH_SETTINGS.showThreadPreviewDetails,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.showThreadPreviewDetails}
              onCheckedChange={(checked) =>
                updatePatchSettings({ showThreadPreviewDetails: Boolean(checked) })
              }
              aria-label={gt`Sidebar hover preview details`}
            />
          }
        />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

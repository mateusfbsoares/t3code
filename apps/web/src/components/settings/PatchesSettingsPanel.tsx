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
    settings.showPreviousThreadTitles !== DEFAULT_PATCH_SETTINGS.showPreviousThreadTitles;

  return (
    <SettingsPageContainer>
      <SettingsSection
        id="patches-thread-titles"
        title={gt`Thread titles`}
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
          description={gt`Show past titles in the chat header title card.`}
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
      </SettingsSection>
    </SettingsPageContainer>
  );
}

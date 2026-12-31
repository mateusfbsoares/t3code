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
    settings.hoverPreviewsNeedCtrl !== DEFAULT_PATCH_SETTINGS.hoverPreviewsNeedCtrl ||
    settings.showPreviousThreadTitles !== DEFAULT_PATCH_SETTINGS.showPreviousThreadTitles;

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
          {...searchableSetting("patch-hover-previews-need-ctrl")}
          devicePreference
          description={gt`Show the previews of sidebar threads, groups, tabs and provider usage rows only while Ctrl is held. A preview stays open while the pointer is inside it. Turn off to show them on hover alone.`}
          resetAction={
            settings.hoverPreviewsNeedCtrl !== DEFAULT_PATCH_SETTINGS.hoverPreviewsNeedCtrl ? (
              <SettingResetButton
                ariaLabel={gt`Reset Hold Ctrl for hover previews to default`}
                onClick={() =>
                  updatePatchSettings({
                    hoverPreviewsNeedCtrl: DEFAULT_PATCH_SETTINGS.hoverPreviewsNeedCtrl,
                  })
                }
              />
            ) : null
          }
          control={
            <Switch
              checked={settings.hoverPreviewsNeedCtrl}
              onCheckedChange={(checked) =>
                updatePatchSettings({ hoverPreviewsNeedCtrl: Boolean(checked) })
              }
              aria-label={gt`Hold Ctrl for hover previews`}
            />
          }
        />
        <SettingsRow
          {...searchableSetting("patch-show-previous-thread-titles")}
          devicePreference
          description={gt`Show past titles in the thread details card that the sidebar shows when there is no room for the full preview.`}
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

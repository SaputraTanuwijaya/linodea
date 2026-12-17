/** Settings section descriptor for the app-update feature. */

import type { SettingsBundle, SettingsSectionDescriptor } from "@/shared/settings";

import { AppUpdateSection } from "./ui/AppUpdateSection";

function AppUpdateSettingsContent({ bundle }: { bundle: SettingsBundle }) {
  return (
    <AppUpdateSection controller={bundle.appUpdate} strings={bundle.strings} />
  );
}

export const appUpdateSettingsSection: SettingsSectionDescriptor = {
  id: "updates",
  title: (strings) => strings.settings.updates.title,
  hint: (strings) => strings.settings.updates.hint,
  Component: AppUpdateSettingsContent,
  // Same condition as the dot on the ••• button, so the dot that brought the
  // user into Settings is still there to follow.
  badge: (bundle) => bundle.appUpdate.state.phase === "ready",
};

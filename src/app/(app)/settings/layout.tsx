import { Suspense } from "react";
import { SettingsTabs } from "./settings-tabs";

// Frame for every /settings/* page. Hub tabs switch pages inside the current group; all URLs stay direct.
export default function SettingsLayout({ children }: LayoutProps<"/settings">) {
  return (
    <div className="flex min-w-0 flex-col">
      <Suspense fallback={null}>
        <SettingsTabs />
      </Suspense>
      {children}
    </div>
  );
}

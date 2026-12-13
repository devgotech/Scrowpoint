"use client";

import { THEME_COLOR } from "./theme-store";
import { useTheme } from "./useTheme";

/**
 * The browser bar colour (theme-color). React owns these tags: "match device"
 * renders one per device setting, a choice renders one plain tag. The server
 * and the first client render both say "match device", so hydration always
 * matches and nothing else ever edits them. With a choice opposite to the
 * device, only the bar colour (not the page) catches up at hydration.
 */
export function ThemeColor() {
  const [choice] = useTheme();
  if (choice === "system") {
    return (
      <>
        <meta name="theme-color" media="(prefers-color-scheme: light)" content={THEME_COLOR.light} />
        <meta name="theme-color" media="(prefers-color-scheme: dark)" content={THEME_COLOR.dark} />
      </>
    );
  }
  return <meta name="theme-color" content={THEME_COLOR[choice]} />;
}

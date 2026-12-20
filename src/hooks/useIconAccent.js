import { useSyncExternalStore } from "react";
import {
  calculateAdaptivePrimaryFamily,
  getIconColorSnapshot,
  resolveIconColorSettings,
  subscribeIconColor,
} from "../styles/m3";

// Image overlays can sit on white paper outside M3Theme. Always use the
// light palette for readability, but follow both user color controls.
export function useIconAccent() {
  const iconColor = useSyncExternalStore(
    subscribeIconColor,
    getIconColorSnapshot,
    getIconColorSnapshot
  );
  const { hue, level } = resolveIconColorSettings(iconColor);
  const accent = calculateAdaptivePrimaryFamily(hue, "light", level.strength);
  return { hue, accent };
}

import { useSyncExternalStore } from "react";
import {
  getIconColorSnapshot,
  resolveIconHue,
  resolveM3Colors,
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
  return {
    hue: resolveIconHue(iconColor),
    accent: resolveM3Colors("light", "blue", iconColor),
  };
}

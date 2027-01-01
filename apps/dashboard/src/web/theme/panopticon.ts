/**
 * Panopticon's look. Neutral supplies the shapes and the type; the colours are ours and carry the meaning:
 * petrol (the accent) is what the owner does, plum (the purple roles) is what happens by itself.
 * After a change: npm run theme -w @pan/dashboard
 */
import { defineTheme } from "@astryxdesign/core/theme";
import { themePalette } from "@astryxdesign/core/palette";
import { neutralTheme } from "@astryxdesign/theme-neutral";

export const panopticonTheme = defineTheme({
  name: "panopticon",
  extends: neutralTheme,
  palette: themePalette({ accent: "#0b6b63", neutral: "#61706c" }),
  typography: { scale: { base: 14, ratio: 1.18 } },
  radius: { base: 4, multiplier: 0.75 },
  tokens: {
    "--color-accent-muted": ["#e1f0ed", "#163733"],
    "--color-background-purple": ["#f3e3ef", "#3d2338"],
    "--color-border-purple": ["#8a3577", "#dc9bcb"],
    "--color-icon-purple": ["#8a3577", "#dc9bcb"],
    "--color-text-purple": ["#7a2a69", "#e6b0d8"],
    // Platforms. Checked for colour-blind separation on both surfaces; the table view covers the light contrast warning.
    "--color-data-categorical-blue": ["#257de0", "#338ced"],
    "--color-data-categorical-orange": ["#f47230", "#e76624"],
    "--color-data-categorical-teal": ["#00b894", "#00a888"],
    "--color-data-categorical-red": ["#b3292b", "#f28b87"],
  },
});

import { STRATEGIC_IMPACTS, type StrategicImpact } from "@shared/schema";

export const IMPACT_LABELS: Record<StrategicImpact, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
};

export function impactLabel(value: string | null | undefined): string | null {
  return value && (STRATEGIC_IMPACTS as readonly string[]).includes(value)
    ? IMPACT_LABELS[value as StrategicImpact]
    : null;
}

/** 2.5 -> "2.5h", 3 -> "3h". */
export function formatHours(hours: number): string {
  return `${Math.round(hours * 100) / 100}h`;
}

/**
 * Task tile fill by strategic impact: the brighter the yellow, the higher the impact.
 * Tiles without an impact stay white. Each tile also names its impact in text.
 */
const IMPACT_TILE: Record<StrategicImpact | "none", string> = {
  high: "bg-walden-sun border-walden-sun",
  medium: "bg-walden-sun-mid border-walden-sun-mid",
  low: "bg-walden-cream border-walden-line",
  none: "bg-card border-border/60",
};

export function impactTileClass(value: string | null | undefined): string {
  return IMPACT_TILE[(impactLabel(value) ? value : "none") as StrategicImpact | "none"];
}

export const IMPACT_LEGEND = [
  { label: "High", className: IMPACT_TILE.high },
  { label: "Medium", className: IMPACT_TILE.medium },
  { label: "Low", className: IMPACT_TILE.low },
  { label: "Not set", className: IMPACT_TILE.none },
] as const;

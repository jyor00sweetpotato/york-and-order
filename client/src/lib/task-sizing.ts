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
 * Strip across the top of a task tile, colored by strategic impact: the brighter
 * the yellow, the higher the impact. It also names the impact in text, and tasks
 * without an impact get no strip.
 */
const IMPACT_BAR: Record<StrategicImpact, string> = {
  high: "bg-walden-sun",
  medium: "bg-walden-sun-mid",
  low: "bg-walden-cream",
};

export function impactBarClass(value: string | null | undefined): string | null {
  return impactLabel(value) ? IMPACT_BAR[value as StrategicImpact] : null;
}

export const IMPACT_LEGEND = [
  { label: "High", className: IMPACT_BAR.high },
  { label: "Medium", className: IMPACT_BAR.medium },
  { label: "Low", className: IMPACT_BAR.low },
] as const;

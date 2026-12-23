export const HOME = "#338ced";
export const AWAY = "#e76624";

export const pct = (v: number | null | undefined, digits = 0) => (v == null ? "n/a" : `${(v * 100).toFixed(digits)}%`);
export const signedPct = (v: number | null | undefined, digits = 1) => {
  if (v == null) return "n/a";
  const s = Math.abs(v * 100).toFixed(digits);
  if (Number(s) === 0) return `${s}%`; // no sign on a value that rounds to zero
  return `${v > 0 ? "+" : "−"}${s}%`;
};
export const num = (v: number | null | undefined, digits = 1) => (v == null ? "n/a" : v.toFixed(digits));
export const int = (v: number | null | undefined) => (v == null ? "n/a" : Math.round(v).toLocaleString("en-US"));

const ORD = ["", "1st", "2nd", "3rd", "4th"];
export function downDistance(down: number | null | undefined, togo: number | null | undefined): string | null {
  if (!down || togo == null) return null;
  return `${ORD[down] ?? `${down}th`} & ${togo}`;
}

export const quarter = (q: number) => (q <= 4 ? `Q${q}` : "OT");

export function coverageName(raw: string | null | undefined): string {
  if (!raw) return "unlabelled";
  if (raw === "2_MAN") return "2-Man";
  return raw.toLowerCase().replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());
}

export function routeName(raw: string | null | undefined): string {
  return raw ? raw.toLowerCase().replace(/_/g, " ") : "route n/a";
}

export const PLAY_TYPE: Record<string, string> = {
  pass: "Pass", run: "Run", punt: "Punt", kickoff: "Kickoff", field_goal: "Field goal", extra_point: "Extra point",
  qb_kneel: "Kneel", qb_spike: "Spike", no_play: "No play",
};

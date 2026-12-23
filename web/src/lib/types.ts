// Shapes of the JSON written by scripts/export_web.py.

export type Side = "off" | "def";

export interface Player {
  id: number;
  name: string;
  pos: string;
  side: Side;
  role: string; // "Passer" | "Targeted Receiver" | "Other Route Runner" | "Defensive Coverage"
  xy: (number | null)[]; // flat [x0, y0, x1, y1, ...], one pair per frame, null where not tracked
}

export interface PlaySummary {
  passer_name: string;
  target_name: string;
  nearest_defender_name: string | null;
  time_to_throw: number;
  separation_at_throw: number;
  separation_at_arrival: number | null;
  closing_speed: number | null;
  air_yards: number;
  air_time: number;
  cp_at_throw: number;
  cp_at_arrival: number;
  complete: boolean;
  interception: boolean;
  man_zone: string | null;
  coverage: string | null;
  pressure: boolean | null;
  route: string | null;
  formation: string | null;
  pass_rushers: number | null;
  tight_window: boolean;
}

export interface Play {
  game_id: number;
  play_id: number;
  week: number;
  offense: string;
  defense: string;
  down: number;
  ydstogo: number;
  los: number; // x of the line of scrimmage, offense moving toward +x
  land: [number, number];
  n_frames: number; // frames from the snap to the arrival, 10 per second
  n_pre: number; // frame of the throw
  players: Player[];
  live: { cp: (number | null)[]; sep: (number | null)[] }; // index 0 is the throw
  summary: PlaySummary;
  description: string;
  why?: string;
}

export interface FeedRow {
  play_id: number;
  qtr: number;
  time: string;
  down: number | null;
  ydstogo: number | null;
  yrdln: string | null;
  posteam: string | null;
  defteam: string | null;
  play_type: string;
  desc: string;
  yards_gained: number | null;
  epa: number | null;
  home_wp: number | null;
  total_home_score: number;
  total_away_score: number;
  passer_player_name: string | null;
  receiver_player_name: string | null;
  rusher_player_name: string | null;
  pass_attempt: number | null;
  complete_pass: number | null;
  interception: number | null;
  sack: number | null;
  rush_attempt: number | null;
  touchdown: number | null;
  passing_yards: number | null;
  receiving_yards: number | null;
  rushing_yards: number | null;
  qb_scramble: number | null;
  penalty: number | null;
  tracked: boolean;
}

export interface GameMeta {
  game_id: number;
  week: number;
  home: string;
  away: string;
  home_score: number;
  away_score: number;
  date: string;
  stadium: string;
  roof: string;
  tracked_plays?: number;
  feed_plays?: number;
}

export interface Game {
  meta: GameMeta;
  feed: FeedRow[];
  plays: Record<string, Play>;
}

export type Row = Record<string, number | string | boolean | null>;
export type Season = Record<string, Row[]>;

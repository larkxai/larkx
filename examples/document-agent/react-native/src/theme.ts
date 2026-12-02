export interface Palette {
  readonly background: string;
  readonly card: string;
  readonly ink: string;
  readonly muted: string;
  readonly accent: string;
  readonly line: string;
  readonly user: string;
  readonly danger: string;
}

export const light: Palette = {
  background: "#f4f1ea",
  card: "#ffffff",
  ink: "#1c1915",
  muted: "#6b645c",
  accent: "#0f6e56",
  line: "#e4ddd2",
  user: "#e7f3ef",
  danger: "#8d3b32",
};

export const dark: Palette = {
  background: "#121410",
  card: "#1c211c",
  ink: "#f3efe6",
  muted: "#a39b90",
  accent: "#8fd9c2",
  line: "#2c332c",
  user: "#24312c",
  danger: "#f0b4ac",
};

export const AGENT_MARK: Record<string, string> = {
  orchestrator: "◈",
  "document-agent": "▤",
  "financial-agent": "€",
  "deadline-agent": "◷",
  "action-plan-agent": "☑",
};

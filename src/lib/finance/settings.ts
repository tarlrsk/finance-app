// Per-user settings kept in the Memory tab (set by chat or edited in the sheet).
import { memoryValue, type Snapshot } from "@/lib/finance/model";

/** Who decides uncertain statement matches: the AI ("auto", default) or the user ("ask"). */
export const DUPLICATE_MODE_KEY = "duplicate_mode";
export type DuplicateMode = "auto" | "ask";

/** Whether the AI saves rules for everyday items by itself ("on", default) or asks first ("off"). */
export const AUTO_RULES_KEY = "auto_rules";

/** Whether a connected Google Calendar is read ("on", default) or left alone ("off"). */
export const USE_CALENDAR_KEY = "use_calendar";

/** The user's own instructions for the AI, like a Claude project's instructions. */
export const INSTRUCTIONS_KEY = "instructions";
export const MAX_INSTRUCTIONS = 1000;

/** What the AI has learned about the user (routines, where they work, who they pay), like Claude's memory. */
export const PROFILE_KEY = "about_user";
export const MAX_PROFILE = 1500;

export const profileOf = (data: Snapshot): string =>
  (memoryValue(data, PROFILE_KEY) ?? "").trim().slice(0, MAX_PROFILE);

export const duplicateModeOf = (data: Snapshot): DuplicateMode =>
  memoryValue(data, DUPLICATE_MODE_KEY)?.trim().toLowerCase() === "ask"
    ? "ask"
    : "auto";

export const autoRulesOf = (data: Snapshot): boolean =>
  !["off", "no", "false", "ask"].includes(
    memoryValue(data, AUTO_RULES_KEY)?.trim().toLowerCase() ?? "",
  );

export const calendarOnOf = (data: Pick<Snapshot, "memory">): boolean =>
  !["off", "no", "false"].includes(
    memoryValue(data, USE_CALENDAR_KEY)?.trim().toLowerCase() ?? "",
  );

export const instructionsOf = (data: Snapshot): string =>
  (memoryValue(data, INSTRUCTIONS_KEY) ?? "").trim().slice(0, MAX_INSTRUCTIONS);

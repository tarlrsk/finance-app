// The Months & credit cards page: what the browser asks for and gets back (shared by both sides).
import { z } from "zod";
import type { StartDay } from "@/lib/finance/periods";

export type DaySettings = {
  today: string; // YYYY-MM-DD, Bangkok
  startDay: StartDay;
  cards: { name: string; statementDay: number; dueDay: number }[]; // open cards; 0 = not set
};

const day = z.number().int().min(1).max(31);
const dayOrNone = z.number().int().min(0).max(31);

export const daySettingsChange = z.union([
  z.strictObject({ startDay: z.union([day, z.literal("last")]) }),
  z.strictObject({
    card: z.string().min(1).max(60),
    statementDay: dayOrNone,
    dueDay: dayOrNone,
  }),
]);
export type DaySettingsChange = z.infer<typeof daySettingsChange>;

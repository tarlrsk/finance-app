import { buildContext } from "@/lib/finance/prompt";

/** Everything the AI is told from the sheet, both parts together. */
export function wholeContext(...args: Parameters<typeof buildContext>): string {
  const { lasting, live } = buildContext(...args);
  return `${lasting}\n\n${live}`;
}

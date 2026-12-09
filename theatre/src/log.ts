// Structured logs (C-1.14): one JSON line per event, so Workers Logs can filter and count them by field.
// Never log tokens, passwords, names, chat, codes or addresses: only what happened and why.

export type LogFields = Record<string, string | number | boolean | null>;

export function logEvent(level: "info" | "warn" | "error", event: string, fields: LogFields = {}): void {
  const line = JSON.stringify({ event, ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

/** An error as log fields: its name and message (and the first stack frames), no request data. */
export function errorFields(e: unknown): LogFields {
  if (!(e instanceof Error)) return { error: String(e).slice(0, 500) };
  return {
    error: `${e.name}: ${e.message}`.slice(0, 500),
    stack: (e.stack ?? "").split("\n").slice(1, 4).join(" | ").slice(0, 500),
  };
}

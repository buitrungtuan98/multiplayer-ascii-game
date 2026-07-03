// Single-line JSON to stdout (STANDARDS §6) — the shared helper the four workers
// used to hand-assemble as template strings.

type Level = "INFO" | "WARN" | "ERROR";

export interface Logger {
  info(message: string, extra?: Record<string, unknown>): void;
  warn(message: string, extra?: Record<string, unknown>): void;
  error(message: string, extra?: Record<string, unknown>): void;
}

export function createLogger(service: string): Logger {
  const emit = (level: Level, message: string, extra?: Record<string, unknown>) => {
    const line = JSON.stringify({
      timestamp: new Date().toISOString(),
      service,
      level,
      message,
      ...extra,
    });
    if (level === "ERROR") console.error(line);
    else console.log(line);
  };
  return {
    info: (m, e) => emit("INFO", m, e),
    warn: (m, e) => emit("WARN", m, e),
    error: (m, e) => emit("ERROR", m, e),
  };
}

type LogLevel = "debug" | "info" | "warn" | "error";

interface LogEntry {
  level: LogLevel;
  timestamp: string;
  message: string;
  errorName?: string;
  stack?: string;
  [key: string]: unknown;
}

function writeLine(stream: NodeJS.WriteStream, entry: LogEntry): void {
  stream.write(`${JSON.stringify(entry)}\n`);
}

function serializeError(err: unknown): {
  message: string;
  errorName?: string;
  stack?: string;
} {
  if (err instanceof Error) {
    return {
      message: err.message,
      errorName: err.name,
      stack: err.stack,
    };
  }
  return { message: typeof err === "string" ? err : JSON.stringify(err) };
}

export const logger = {
  debug(message: string, meta?: Record<string, unknown>): void {
    writeLine(process.stdout, {
      level: "debug",
      timestamp: new Date().toISOString(),
      message,
      ...meta,
    });
  },

  info(message: string, meta?: Record<string, unknown>): void {
    writeLine(process.stdout, {
      level: "info",
      timestamp: new Date().toISOString(),
      message,
      ...meta,
    });
  },

  warn(message: string, meta?: Record<string, unknown>): void {
    writeLine(process.stderr, {
      level: "warn",
      timestamp: new Date().toISOString(),
      message,
      ...meta,
    });
  },

  error(err: unknown, meta?: Record<string, unknown>): void {
    const info = serializeError(err);
    writeLine(process.stderr, {
      level: "error",
      timestamp: new Date().toISOString(),
      ...info,
      ...meta,
    });
  },
};

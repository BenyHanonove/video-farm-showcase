// Shared JSON, logging value types, and canonical env keys
import { EnvKey } from "@vf/shared/config/index";
import type { LogMeta, LoggableValue } from "@vf/shared/json/index";

// Log severity and structured payload types
type LogLevel = "debug" | "info" | "warn" | "error";

interface LogEntry {
  level: LogLevel;
  timestamp: string;
  message: string;
  errorName?: string;
  stack?: string;
  [key: string]: LoggableValue;
}

// Safely JSON-stringify any value: handles circular refs, BigInt, and Error (stack only when LOG_STACKS=1); never throws
export function safeStringify(value: LoggableValue): string {
  const includeStacks = process.env[EnvKey.LogStacks] === "1";
  const ancestors: object[] = [];

  try {
    const serialized = JSON.stringify(
      value,
      function (this: LoggableValue, _key: string, val: LoggableValue) {
        if (typeof val === "bigint") {
          return val.toString();
        }

        if (val instanceof Error) {
          const out: LogMeta = {
            name: val.name,
            message: val.message,
          };
          if (includeStacks && val.stack !== undefined) {
            out.stack = val.stack;
          }
          return out;
        }

        if (typeof val === "object" && val !== null) {
          // Pop ancestors until `this` is on top of the stack (handles shared non-circular refs)
          while (ancestors.length > 0 && ancestors[ancestors.length - 1] !== this) {
            ancestors.pop();
          }
          if (ancestors.includes(val)) {
            return "[Circular]";
          }
          ancestors.push(val);
        }

        return val;
      },
    );
    return serialized ?? "null";
  } catch {
    return JSON.stringify("[Unserializable]");
  }
}

// Write a single JSON log line to the target stream
function writeLine(stream: NodeJS.WriteStream, entry: LogEntry): void {
  stream.write(`${safeStringify(entry)}\n`);
}

// Safely extract message, name, and optional stack from an Error or string
function serializeError(err: Error | string): {
  message: string;
  errorName?: string;
  stack?: string;
} {
  if (err instanceof Error) {
    const info: { message: string; errorName?: string; stack?: string } = {
      message: err.message,
      errorName: err.name,
    };
    if (process.env[EnvKey.LogStacks] === "1" && err.stack !== undefined) {
      info.stack = err.stack;
    }
    return info;
  }
  return { message: err };
}

// Structured JSON logger for all backend Lambdas and scripts
export const logger = {
  debug(message: string, meta?: LogMeta): void {
    writeLine(process.stdout, {
      ...meta,
      level: "debug",
      timestamp: new Date().toISOString(),
      message,
    });
  },

  info(message: string, meta?: LogMeta): void {
    writeLine(process.stdout, {
      ...meta,
      level: "info",
      timestamp: new Date().toISOString(),
      message,
    });
  },

  warn(message: string, meta?: LogMeta): void {
    writeLine(process.stderr, {
      ...meta,
      level: "warn",
      timestamp: new Date().toISOString(),
      message,
    });
  },

  error(err: Error | string, meta?: LogMeta): void {
    const info = serializeError(err);
    writeLine(process.stderr, {
      ...meta,
      level: "error",
      timestamp: new Date().toISOString(),
      ...info,
    });
  },
};

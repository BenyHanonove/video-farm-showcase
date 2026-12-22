// Types for the plain-node pipeline helper
export function deployWithUnlock(options: {
  stage: string;
  isCi: boolean;
  run: (args: string[], onOutput: (text: string) => void) => Promise<boolean>;
}): Promise<boolean>;

import { createDeveloperLogger, type DeveloperLogger } from '@guitardsl/logging';

export interface WorkspaceLogger extends DeveloperLogger {
  flush(timeoutMs?: number): Promise<boolean>;
}

let activeLogger: WorkspaceLogger = {
  ...createDeveloperLogger(() => {}),
  flush: async () => true
};

export function configureWorkspaceLogger(logger: WorkspaceLogger): void {
  activeLogger = logger;
}

export function getWorkspaceLogger(): WorkspaceLogger {
  return activeLogger;
}

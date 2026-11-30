export interface StartServerOptions {
  port: number;
  liftHome: string;
  geminiHome: string;
}

export interface RunningServer {
  url: string;
  close: () => Promise<void>;
}

export async function startServer(
  _opts: StartServerOptions,
): Promise<RunningServer> {
  throw new Error('Web UI server not yet implemented');
}

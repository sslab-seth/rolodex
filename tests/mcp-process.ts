// A minimal MCP client over a child process, so tests see the exact bytes on stdout.

interface Reply {
  id?: number;
  result?: Record<string, unknown>;
  error?: { message: string };
}

export type McpProcess = ReturnType<typeof startMcp>;

// Node on Windows needs a few system variables to start. Never the whole environment:
// tests isolate the database through ROLODEX_DB.
const WINDOWS_VARS = [
  "Path",
  "SystemRoot",
  "SYSTEMROOT",
  "USERPROFILE",
  "LOCALAPPDATA",
  "APPDATA",
  "TEMP",
  "TMP",
  "PATHEXT",
  "COMSPEC",
];

function baseEnv(): Record<string, string> {
  const base: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: process.env.HOME ?? "",
  };
  if (process.platform === "win32") {
    for (const name of WINDOWS_VARS) {
      const value = process.env[name];
      if (value !== undefined) base[name] = value;
    }
  }
  return base;
}

export function startMcp(cmd: string[], env: Record<string, string>) {
  const proc = Bun.spawn(cmd, {
    env: { ...baseEnv(), ...env },
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const stderr = new Response(proc.stderr).text();
  const waiting = new Map<number, (r: Reply) => void>();
  let stdout = "";
  let id = 0;

  const reading = (async () => {
    const decoder = new TextDecoder();
    let rest = "";
    for await (const chunk of proc.stdout) {
      const text = decoder.decode(chunk, { stream: true });
      stdout += text;
      const lines = (rest + text).split("\n");
      rest = lines.pop() ?? "";
      for (const line of lines) {
        const reply = JSON.parse(line) as Reply;
        if (reply.id !== undefined) waiting.get(reply.id)?.(reply);
      }
    }
  })();

  const send = (message: Record<string, unknown>) => {
    proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    proc.stdin.flush();
  };
  const notify = (method: string) => send({ method });
  const request = async (method: string, params: Record<string, unknown> = {}): Promise<Reply> => {
    const me = ++id;
    const reply = new Promise<Reply>((resolve) => waiting.set(me, resolve));
    send({ id: me, method, params });
    const gone = proc.exited.then(async (code) => {
      await reading;
      throw new Error(`server exited with ${code}: ${await stderr}`);
    });
    return Promise.race([reply, gone]);
  };

  return {
    notify,
    request,
    async initialize() {
      const reply = await request("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "0" },
      });
      notify("notifications/initialized");
      return reply;
    },
    /** Call a tool that must succeed, and parse its answer. */
    // biome-ignore lint/suspicious/noExplicitAny: tests check the fields they need
    async call(name: string, args: Record<string, unknown> = {}): Promise<any> {
      const { result, error } = await request("tools/call", { name, arguments: args });
      const text = (result?.content as { text: string }[] | undefined)?.[0]?.text ?? "";
      if (error || result?.isError) throw new Error(error?.message ?? text);
      return JSON.parse(text);
    },
    /** Close stdin, as a client does, and wait for the server to exit. */
    async end() {
      proc.stdin.end();
      const exitCode = await proc.exited;
      await reading;
      return { exitCode, stdout, stderr: await stderr };
    },
  };
}

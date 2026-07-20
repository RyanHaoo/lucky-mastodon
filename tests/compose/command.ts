import { type ChildProcess, spawn } from "node:child_process";
import {
  baseComposeFile,
  type ComposeContext,
  repositoryRoot,
  testComposeFile,
} from "./context.ts";

export interface CommandOptions {
  allowFailure?: boolean;
  capture?: boolean;
  environment?: NodeJS.ProcessEnv;
  ignoreSignal?: boolean;
}

export interface CommandResult {
  code: number | null;
  stderr: string;
  stdout: string;
}

export class CommandRunner {
  activeChild?: ChildProcess;
  activeChildIgnoresSignal = false;
  readonly context: ComposeContext;
  receivedSignal?: NodeJS.Signals;

  constructor(context: ComposeContext) {
    this.context = context;
  }

  handleSignal(signal: NodeJS.Signals): void {
    this.receivedSignal ??= signal;
    if (!this.activeChildIgnoresSignal) {
      this.activeChild?.kill(signal);
    }
  }

  async run(
    executable: string,
    arguments_: readonly string[],
    options: CommandOptions = {},
  ): Promise<CommandResult> {
    const {
      allowFailure = false,
      capture = false,
      environment = {},
      ignoreSignal = false,
    } = options;

    if (this.receivedSignal && !ignoreSignal) {
      throw new Error(`Interrupted by ${this.receivedSignal}.`);
    }

    return new Promise<CommandResult>((resolve, reject) => {
      const child = spawn(executable, [...arguments_], {
        cwd: repositoryRoot,
        env: {
          ...this.context.commandEnvironment,
          ...environment,
        },
        stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
        windowsHide: true,
      });
      this.activeChild = child;
      this.activeChildIgnoresSignal = ignoreSignal;

      let stderr = "";
      let stdout = "";
      if (capture) {
        child.stdout?.setEncoding("utf8");
        child.stderr?.setEncoding("utf8");
        child.stdout?.on("data", (chunk: string) => {
          stdout += chunk;
        });
        child.stderr?.on("data", (chunk: string) => {
          stderr += chunk;
        });
      }

      child.once("error", reject);
      child.once("close", (code) => {
        if (this.activeChild === child) {
          this.activeChild = undefined;
          this.activeChildIgnoresSignal = false;
        }

        const result = {
          code,
          stderr: stderr.trim(),
          stdout: stdout.trim(),
        };
        if (code === 0 || allowFailure) {
          resolve(result);
          return;
        }

        const detail = result.stderr ? `\n${result.stderr}` : "";
        reject(
          new Error(
            `${executable} ${arguments_.join(" ")} exited with ${code}.${detail}`,
          ),
        );
      });
    });
  }

  runDocker(
    arguments_: readonly string[],
    options?: CommandOptions,
  ): Promise<CommandResult> {
    return this.run("docker", arguments_, options);
  }

  runCompose(
    arguments_: readonly string[],
    options?: CommandOptions,
  ): Promise<CommandResult> {
    return this.runDocker(
      [
        "compose",
        "--env-file",
        this.context.environmentFile,
        "--file",
        baseComposeFile,
        "--file",
        testComposeFile,
        "--project-name",
        this.context.projectName,
        ...arguments_,
      ],
      options,
    );
  }

  runBaseCompose(
    arguments_: readonly string[],
    options?: CommandOptions,
  ): Promise<CommandResult> {
    return this.runDocker(
      [
        "compose",
        "--env-file",
        this.context.environmentFile,
        "--file",
        baseComposeFile,
        "--project-name",
        this.context.projectName,
        ...arguments_,
      ],
      options,
    );
  }
}

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run("git", args, { cwd, maxBuffer: 10 * 1024 * 1024 });
    return stdout.trim();
  } catch (e) {
    const err = e as { stderr?: string; message: string };
    throw new Error(`git ${args[0]} failed: ${(err.stderr || err.message).trim()}`);
  }
}

const BRANCH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/**
 * Creates a local branch and commits only the given paths. Nothing is pushed:
 * publishing a branch and opening a pull request stay with the person.
 */
export async function commitOnNewBranch(
  root: string,
  branch: string,
  paths: string[],
  message: string,
): Promise<string> {
  if (!BRANCH.test(branch) || branch.includes("..") || branch.endsWith("/") || branch.endsWith(".lock")) {
    throw new Error(`Not a usable branch name: "${branch}"`);
  }
  let inside = "";
  try {
    inside = await git(root, ["rev-parse", "--is-inside-work-tree"]);
  } catch {
    inside = "";
  }
  if (inside !== "true") {
    throw new Error(`${root} is not inside a git repository, so a branch cannot be created. Run git init first, or export without a branch.`);
  }
  const existing = await git(root, ["branch", "--list", branch]);
  if (existing) throw new Error(`Branch "${branch}" already exists. Pick another name.`);

  await git(root, ["checkout", "-b", branch]);
  await git(root, ["add", "--", ...paths]);
  await git(root, ["commit", "-m", message, "--", ...paths]);
  return git(root, ["rev-parse", "--short", "HEAD"]);
}

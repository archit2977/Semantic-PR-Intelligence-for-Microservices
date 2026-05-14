import { execFile } from "node:child_process";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type ResolvedGithubPr = {
  repoPath: string;
  baseRef: string;
  compareRef: string;
  metadata: {
    owner: string;
    repo: string;
    pullNumber: number;
    url: string;
    baseRef: string;
    headRef: string;
  };
};

type PullResponse = {
  base: { ref: string; sha: string };
  head: { ref: string; sha: string };
};

export async function resolveGithubPullRequest(prUrl: string, token?: string): Promise<ResolvedGithubPr> {
  const parsed = parseGithubPullUrl(prUrl);
  const cacheRoot = path.resolve(".cache", "repos");
  await mkdir(cacheRoot, { recursive: true });

  const repoPath = path.join(cacheRoot, `${parsed.owner}__${parsed.repo}`);
  const cloneUrl = buildCloneUrl(parsed.owner, parsed.repo, token);
  const sshCloneUrl = `git@github.com:${parsed.owner}/${parsed.repo}.git`;
  const publicUrl = `https://github.com/${parsed.owner}/${parsed.repo}.git`;

  await ensureRepo(repoPath, cloneUrl, sshCloneUrl);
  await git(repoPath, ["remote", "set-url", "origin", token ? cloneUrl : publicUrl]);
  try {
    await git(repoPath, ["fetch", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*"]);
    await git(repoPath, ["fetch", "origin", `pull/${parsed.pullNumber}/head:refs/remotes/origin/pr-${parsed.pullNumber}`]);
  } catch {
    await git(repoPath, ["remote", "set-url", "origin", sshCloneUrl]);
    await git(repoPath, ["fetch", "--prune", "origin", "+refs/heads/*:refs/remotes/origin/*"]);
    await git(repoPath, ["fetch", "origin", `pull/${parsed.pullNumber}/head:refs/remotes/origin/pr-${parsed.pullNumber}`]);
  }

  const pull = await fetchPullMetadata(parsed.owner, parsed.repo, parsed.pullNumber, token).catch(() => ({
    base: { ref: "main", sha: "" },
    head: { ref: `pr-${parsed.pullNumber}`, sha: "" }
  }));
  const baseRef = `origin/${pull.base.ref}`;
  const compareRef = `origin/pr-${parsed.pullNumber}`;

  return {
    repoPath,
    baseRef,
    compareRef,
    metadata: {
      owner: parsed.owner,
      repo: parsed.repo,
      pullNumber: parsed.pullNumber,
      url: prUrl,
      baseRef: pull.base.ref,
      headRef: pull.head.ref
    }
  };
}

function parseGithubPullUrl(prUrl: string) {
  const url = new URL(prUrl);
  if (url.hostname !== "github.com") throw new Error("Only github.com pull request URLs are supported right now.");
  const [, owner, repo, kind, pullNumber] = url.pathname.split("/");
  if (!owner || !repo || kind !== "pull" || !pullNumber) throw new Error("Use a GitHub PR URL like https://github.com/owner/repo/pull/123.");
  return { owner, repo, pullNumber: Number(pullNumber) };
}

function buildCloneUrl(owner: string, repo: string, token?: string) {
  if (!token) return `https://github.com/${owner}/${repo}.git`;
  return `https://x-access-token:${encodeURIComponent(token)}@github.com/${owner}/${repo}.git`;
}

async function ensureRepo(repoPath: string, cloneUrl: string, sshCloneUrl: string) {
  try {
    await git(repoPath, ["rev-parse", "--git-dir"]);
  } catch {
    await mkdir(path.dirname(repoPath), { recursive: true });
    try {
      await execFileAsync("git", ["clone", "--no-checkout", cloneUrl, repoPath], { maxBuffer: 1024 * 1024 * 20 });
    } catch {
      await execFileAsync("git", ["clone", "--no-checkout", sshCloneUrl, repoPath], { maxBuffer: 1024 * 1024 * 20 });
    }
  }
}

async function fetchPullMetadata(owner: string, repo: string, pullNumber: number, token?: string): Promise<PullResponse> {
  const response = await fetch(`https://api.github.com/repos/${owner}/${repo}/pulls/${pullNumber}`, {
    headers: {
      Accept: "application/vnd.github+json",
      "User-Agent": "semantic-pr-intelligence-local-mvp",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  });

  if (!response.ok) {
    throw new Error(`GitHub API failed for PR #${pullNumber}: ${response.status} ${response.statusText}`);
  }

  return response.json() as Promise<PullResponse>;
}

async function git(cwd: string, args: string[]) {
  const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: 1024 * 1024 * 20 });
  return stdout.trim();
}

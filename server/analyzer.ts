import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
  AiInsights,
  AnalyzeRequest,
  AnalyzeResult,
  ChangedFile,
  GraphEdge,
  GraphNode,
  NodeType,
  RelationType,
  RiskFinding,
  RiskLevel
} from "../shared/types";

const execFileAsync = promisify(execFile);

const riskRank: Record<RiskLevel, number> = {
  low: 1,
  medium: 2,
  high: 3,
  critical: 4
};

type AnalyzeOptions = {
  source?: "local" | "github";
  github?: AnalyzeResult["github"];
};

export async function analyzePullRequest(request: AnalyzeRequest, options: AnalyzeOptions = {}): Promise<AnalyzeResult> {
  if (!request.repoPath || !request.baseRef || !request.compareRef) {
    throw new Error("repoPath, baseRef, and compareRef are required.");
  }

  const repoPath = path.resolve(request.repoPath);
  await assertGitRepo(repoPath);

  const compareRange = `${request.baseRef}...${request.compareRef}`;
  const nameStatus = await git(repoPath, ["diff", "--name-status", compareRange]);
  const numstat = await git(repoPath, ["diff", "--numstat", compareRange]);
  const changedPaths = parseNameStatus(nameStatus);
  const stats = parseNumstat(numstat);

  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const risks: RiskFinding[] = [];
  const changedFiles: ChangedFile[] = [];

  addNode(nodes, {
    id: "pr",
    label: options.github ? `PR #${options.github.pullNumber}` : "PR Changes",
    type: "pr",
    changed: true,
    risk: "medium",
    reasons: ["Compared selected refs"]
  });

  for (const filePath of changedPaths) {
    const content = await readFileAtRef(repoPath, request.compareRef, filePath);
    const classification = classifyFile(filePath, content);
    const fileStats = stats.get(filePath) ?? { additions: 0, deletions: 0 };
    const fileRisk = scoreFileRisk(filePath, content, classification.type, fileStats.additions + fileStats.deletions);
    const reasons = buildReasons(filePath, content, classification.type, fileRisk);

    changedFiles.push({
      path: filePath,
      additions: fileStats.additions,
      deletions: fileStats.deletions,
      risk: fileRisk,
      reasons
    });

    const semanticNodeId = nodeId(classification.type, classification.label);
    addNode(nodes, {
      id: semanticNodeId,
      label: classification.label,
      type: classification.type,
      changed: true,
      risk: fileRisk,
      filePath,
      reasons
    });
    edges.push({ source: "pr", target: semanticNodeId, relation: "changes" });

    for (const relation of inferRelations(content)) {
      const targetId = nodeId(relation.type, relation.label);
      addNode(nodes, {
        id: targetId,
        label: relation.label,
        type: relation.type,
        changed: false,
        risk: relation.risk,
        reasons: [relation.reason]
      });
      edges.push({ source: semanticNodeId, target: targetId, relation: relation.relation });
    }

    risks.push(...findRisks(filePath, content, fileRisk));
  }

  const sortedFiles = changedFiles.sort((a, b) => riskRank[b.risk] - riskRank[a.risk]);
  const sortedRisks = risks.sort((a, b) => riskRank[b.level] - riskRank[a.level]);
  const nodeList = Array.from(nodes.values());
  const summary = summarize(sortedFiles, sortedRisks);
  const insights = await buildInsights(sortedFiles, nodeList, edges, sortedRisks, summary);
  const mermaid = toMermaid(nodeList, edges);

  return {
    repoPath,
    baseRef: request.baseRef,
    compareRef: request.compareRef,
    source: options.source ?? "local",
    github: options.github,
    changedFiles: sortedFiles,
    nodes: nodeList,
    edges,
    risks: sortedRisks,
    summary,
    insights,
    mermaid
  };
}

async function assertGitRepo(repoPath: string) {
  await access(path.join(repoPath, ".git"));
}

async function git(cwd: string, args: string[]) {
  const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: 1024 * 1024 * 30 });
  return stdout.trim();
}

function parseNameStatus(output: string) {
  return output
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => line.split(/\s+/).at(-1))
    .filter((value): value is string => Boolean(value));
}

function parseNumstat(output: string) {
  const stats = new Map<string, { additions: number; deletions: number }>();
  for (const line of output.split(/\r?\n/).filter(Boolean)) {
    const [additions, deletions, ...fileParts] = line.split(/\s+/);
    stats.set(fileParts.join(" "), {
      additions: Number.parseInt(additions, 10) || 0,
      deletions: Number.parseInt(deletions, 10) || 0
    });
  }
  return stats;
}

async function readFileAtRef(repoPath: string, ref: string, filePath: string) {
  try {
    return await git(repoPath, ["show", `${ref}:${filePath}`]);
  } catch {
    return readOptionalFile(path.join(repoPath, filePath));
  }
}

async function readOptionalFile(filePath: string) {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

function classifyFile(filePath: string, content: string): { type: NodeType; label: string } {
  const className = content.match(/\b(?:class|interface|record|enum)\s+([A-Z][A-Za-z0-9_]*)/)?.[1] ?? path.basename(filePath);
  if (/README|docs\/|\.md$/i.test(filePath)) return { type: "docs", label: path.basename(filePath) };
  if (/src\/test|Test\.java$/.test(filePath)) return { type: "test", label: className };
  if (/\.sql$|schema|migration|db\//i.test(filePath)) return { type: "database", label: path.basename(filePath) };
  if (/k8s\/|Dockerfile|docker-compose|serviceaccount|configmap|deployment\.ya?ml/i.test(filePath)) return { type: "deployment", label: path.basename(filePath) };
  if (/@RestController|@Controller/.test(content) || /Controller\.java$/.test(filePath)) return { type: "controller", label: className };
  if (/@Service/.test(content) || /Service\.java$/.test(filePath)) return { type: "service", label: className };
  if (/@Repository/.test(content) || /Repository\.java$/.test(filePath)) return { type: "repository", label: className };
  if (/@KafkaListener|KafkaTemplate|spring-kafka/.test(content)) return { type: "kafka", label: className };
  if (/@FeignClient|WebClient|RestTemplate/.test(content)) return { type: "client", label: className };
  if (/application\.(yml|yaml|properties)$|Config\.java$/.test(filePath)) return { type: "config", label: className };
  if (/\/model\/|\/models\/|\/dto\/|Entity\.java$|DTO\.java$|Request\.java$|Response\.java$/.test(filePath)) return { type: "model", label: className };
  return { type: filePath.endsWith(".java") ? "unknown" : "file", label: className };
}

function scoreFileRisk(filePath: string, content: string, type: NodeType, churn: number): RiskLevel {
  if (/secret|credential|service-account|private-key/i.test(filePath) || /PRIVATE KEY|client_secret|api[_-]?key/i.test(content)) return "critical";
  if (type === "database") return "critical";
  if (/@KafkaListener|KafkaTemplate|@FeignClient|WebClient|RestTemplate/.test(content)) return "high";
  if (type === "controller" || type === "repository" || type === "deployment" || churn > 250) return "medium";
  if (type === "service" || type === "config") return "medium";
  return "low";
}

function buildReasons(filePath: string, content: string, type: NodeType, risk: RiskLevel) {
  const reasons = [`Detected as ${type}`];
  if (risk === "critical" && type === "database") reasons.push("Database/schema-level change");
  if (/secret|credential|service-account|private-key/i.test(filePath) || /PRIVATE KEY|client_secret|api[_-]?key/i.test(content)) reasons.push("Secret or credential-like content touched");
  if (/@KafkaListener|KafkaTemplate/.test(content)) reasons.push("Kafka contract or event flow touched");
  if (/@RequestMapping|@GetMapping|@PostMapping|@PutMapping|@DeleteMapping|@PatchMapping/.test(content)) reasons.push("HTTP endpoint touched");
  if (/@FeignClient|WebClient|RestTemplate/.test(content)) reasons.push("External service call touched");
  if (type === "config") reasons.push("Runtime configuration touched");
  if (type === "deployment") reasons.push("Deployment/runtime surface touched");
  return reasons;
}

function inferRelations(content: string): Array<{ type: NodeType; label: string; relation: RelationType; risk: RiskLevel; reason: string }> {
  const relations: Array<{ type: NodeType; label: string; relation: RelationType; risk: RiskLevel; reason: string }> = [];
  for (const [, name] of content.matchAll(/\b([A-Z][A-Za-z0-9_]*(?:Controller|Service|Repository|Client|Producer|Consumer|Config))\b/g)) {
    const type = name.endsWith("Controller")
      ? "controller"
      : name.endsWith("Repository")
        ? "repository"
        : name.endsWith("Client")
          ? "client"
          : name.endsWith("Producer") || name.endsWith("Consumer")
            ? "kafka"
            : name.endsWith("Config")
              ? "config"
              : "service";
    relations.push({ type, label: name, relation: "uses", risk: type === "kafka" || type === "client" ? "high" : "medium", reason: "Referenced by changed code" });
  }
  for (const [, topic] of content.matchAll(/topics?\s*=\s*"([^"]+)"/g)) {
    relations.push({ type: "kafka", label: `Kafka: ${topic}`, relation: "consumes", risk: "high", reason: "Kafka topic referenced" });
  }
  return dedupeRelations(relations);
}

function dedupeRelations<T extends { type: NodeType; label: string; relation: RelationType }>(relations: T[]) {
  const seen = new Set<string>();
  return relations.filter((relation) => {
    const key = `${relation.type}:${relation.label}:${relation.relation}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function findRisks(filePath: string, content: string, level: RiskLevel): RiskFinding[] {
  const risks: RiskFinding[] = [];
  if (/\.sql$|schema|migration|db\//i.test(filePath)) risks.push({ level: "critical", title: "Database impact", detail: "Schema or SQL changes can affect persistence and rollback.", filePath });
  if (/secret|credential|service-account|private-key/i.test(filePath) || /PRIVATE KEY|client_secret|api[_-]?key/i.test(content)) risks.push({ level: "critical", title: "Credential exposure risk", detail: "Review whether secrets or service account material are being committed.", filePath });
  if (/@KafkaListener|KafkaTemplate/.test(content)) risks.push({ level: "high", title: "Kafka/event flow touched", detail: "Review message shape, topic names, and downstream consumers.", filePath });
  if (/@FeignClient|WebClient|RestTemplate/.test(content)) risks.push({ level: "high", title: "External dependency touched", detail: "Review API contract compatibility and timeout/failure behavior.", filePath });
  if (/@PostMapping|@PutMapping|@DeleteMapping|@PatchMapping/.test(content)) risks.push({ level: "medium", title: "Mutating endpoint touched", detail: "Review request validation, authorization, and response compatibility.", filePath });
  if (level === "critical" && risks.length === 0) risks.push({ level, title: "Critical file touched", detail: "Review this file before merge because it matched critical risk heuristics.", filePath });
  return risks;
}

function summarize(files: ChangedFile[], risks: RiskFinding[]) {
  if (files.length === 0) return "No changed files were found for the selected comparison.";
  const highRiskCount = risks.filter((risk) => riskRank[risk.level] >= riskRank.high).length;
  const topFiles = files.slice(0, 3).map((file) => file.path).join(", ");
  return `This PR changes ${files.length} file${files.length === 1 ? "" : "s"}. Highest attention areas: ${topFiles}. ${highRiskCount} high-risk signal${highRiskCount === 1 ? "" : "s"} detected.`;
}

function toMermaid(nodes: GraphNode[], edges: GraphEdge[]) {
  const visibleNodes = pickVisibleNodes(nodes, edges);
  const visibleIds = new Set(visibleNodes.map((node) => node.id));
  const visibleEdges = edges.filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target) && edge.source !== edge.target);
  const lines = ["flowchart LR"];
  const groups: NodeType[] = ["pr", "controller", "service", "repository", "database", "client", "kafka", "config", "deployment", "model", "test", "docs", "unknown", "file"];

  for (const group of groups) {
    const groupNodes = visibleNodes.filter((node) => node.type === group);
    if (groupNodes.length === 0) continue;
    if (group !== "pr") lines.push(`  subgraph ${safeId(group)}Group["${groupLabel(group)}"]`);
    for (const node of groupNodes) {
      const marker = node.changed ? "* " : "";
      lines.push(`    ${safeId(node.id)}["${marker}${escapeLabel(node.label)}"]:::${nodeClass(node)}`);
    }
    if (group !== "pr") lines.push("  end");
  }

  for (const edge of visibleEdges) {
    lines.push(`  ${safeId(edge.source)} -->|${edge.relation}| ${safeId(edge.target)}`);
  }

  lines.push("  classDef pr fill:#111827,stroke:#111827,color:#fff;");
  lines.push("  classDef low fill:#ecfdf5,stroke:#10b981,color:#064e3b;");
  lines.push("  classDef medium fill:#fff7ed,stroke:#f97316,color:#7c2d12;");
  lines.push("  classDef high fill:#fff1f2,stroke:#e11d48,color:#881337;");
  lines.push("  classDef critical fill:#7f1d1d,stroke:#ef4444,color:#fff;");
  return lines.join("\n");
}

function pickVisibleNodes(nodes: GraphNode[], edges: GraphEdge[]) {
  const byRisk = [...nodes].sort((a, b) => riskRank[b.risk] - riskRank[a.risk]);
  const keep = new Set<string>(["pr"]);
  for (const node of byRisk) {
    if (node.type === "file") continue;
    if (node.changed || riskRank[node.risk] >= riskRank.medium) keep.add(node.id);
    if (keep.size >= 90) break;
  }
  for (const edge of edges) {
    if (keep.has(edge.source)) keep.add(edge.target);
    if (keep.has(edge.target)) keep.add(edge.source);
    if (keep.size >= 110) break;
  }
  return nodes.filter((node) => keep.has(node.id));
}

function groupLabel(type: NodeType) {
  const labels: Record<NodeType, string> = {
    pr: "PR",
    file: "Files",
    controller: "API Controllers",
    service: "Services",
    repository: "Repositories",
    kafka: "Kafka / Events",
    client: "External Clients",
    database: "Database",
    config: "Config",
    model: "Models / DTOs",
    test: "Tests",
    docs: "Docs",
    deployment: "Deployment",
    unknown: "Other Code"
  };
  return labels[type];
}

async function buildInsights(files: ChangedFile[], nodes: GraphNode[], edges: GraphEdge[], risks: RiskFinding[], summary: string): Promise<AiInsights> {
  const heuristic = buildHeuristicInsights(files, nodes, edges, risks, summary);
  const ollamaUrl = process.env.OLLAMA_URL;
  if (!ollamaUrl) return heuristic;

  try {
    const response = await fetch(`${ollamaUrl.replace(/\/$/, "")}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: process.env.OLLAMA_MODEL ?? "llama3.1",
        stream: false,
        format: "json",
        prompt: `Return JSON with executiveSummary, reviewerFocus, architectureImpact, questionsForAuthor, rollbackRisks. Analyze this PR signal: ${JSON.stringify({
          summary,
          files: files.slice(0, 40),
          risks: risks.slice(0, 20),
          nodes: nodes.slice(0, 80),
          edgeCount: edges.length
        })}`
      })
    });
    if (!response.ok) return heuristic;
    const payload = (await response.json()) as { response?: string };
    const parsed = JSON.parse(payload.response ?? "{}") as Partial<AiInsights>;
    return {
      ...heuristic,
      mode: "ollama",
      executiveSummary: parsed.executiveSummary ?? heuristic.executiveSummary,
      reviewerFocus: parsed.reviewerFocus ?? heuristic.reviewerFocus,
      architectureImpact: parsed.architectureImpact ?? heuristic.architectureImpact,
      questionsForAuthor: parsed.questionsForAuthor ?? heuristic.questionsForAuthor,
      rollbackRisks: parsed.rollbackRisks ?? heuristic.rollbackRisks
    };
  } catch {
    return heuristic;
  }
}

function buildHeuristicInsights(files: ChangedFile[], nodes: GraphNode[], edges: GraphEdge[], risks: RiskFinding[], summary: string): AiInsights {
  const typeCounts = nodes.reduce<Record<string, number>>((counts, node) => {
    counts[node.type] = (counts[node.type] ?? 0) + 1;
    return counts;
  }, {});

  return {
    mode: "heuristic",
    executiveSummary: summary,
    reviewerFocus: [
      risks[0]?.title ? `Start with: ${risks[0].title}` : "Review the highest-churn changed files first.",
      typeCounts.controller ? "Validate changed API endpoints and request/response compatibility." : "No obvious controller-heavy change detected.",
      typeCounts.database ? "Review schema/data migration behavior and rollback safety." : "Database impact appears limited from static signals.",
      typeCounts.deployment || typeCounts.config ? "Check runtime config, deployment manifests, and secret handling." : "Runtime/deployment surface appears limited."
    ],
    architectureImpact: [
      `${nodes.filter((node) => node.changed).length} changed graph nodes and ${edges.length} inferred relationships.`,
      `${typeCounts.service ?? 0} service nodes, ${typeCounts.controller ?? 0} controller nodes, ${typeCounts.repository ?? 0} repository nodes.`,
      `${typeCounts.client ?? 0} external client nodes and ${typeCounts.kafka ?? 0} event-flow nodes detected.`
    ],
    riskyFiles: files
      .filter((file) => riskRank[file.risk] >= riskRank.medium)
      .slice(0, 8)
      .map((file) => ({ file: file.path, reason: file.reasons.join("; "), severity: file.risk })),
    questionsForAuthor: [
      "Which user or business workflow is intentionally changed by this PR?",
      "Are any API, database, config, or third-party contracts backward incompatible?",
      "What should reviewers test manually before merge?"
    ],
    rollbackRisks: [
      typeCounts.database ? "Database/schema changes may not roll back cleanly without a reverse migration." : "No direct schema rollback signal detected.",
      typeCounts.config ? "Config changes can fail only in deployed environments if secrets/env vars are missing." : "Config rollback risk appears low.",
      risks.length ? "High-risk files should have a targeted rollback or feature-flag plan." : "No high-risk rollback signal detected."
    ]
  };
}

function nodeClass(node: GraphNode) {
  if (node.type === "pr") return "pr";
  return node.risk;
}

function addNode(nodes: Map<string, GraphNode>, node: GraphNode) {
  const existing = nodes.get(node.id);
  if (!existing) {
    nodes.set(node.id, node);
    return;
  }
  if (riskRank[node.risk] > riskRank[existing.risk]) existing.risk = node.risk;
  existing.changed = existing.changed || node.changed;
  existing.reasons = Array.from(new Set([...existing.reasons, ...node.reasons]));
}

function nodeId(type: string, value: string) {
  return `${type}_${value}`.replace(/[^A-Za-z0-9_]/g, "_");
}

function safeId(value: string) {
  return value.replace(/[^A-Za-z0-9_]/g, "_");
}

function escapeLabel(value: string) {
  return value.replace(/"/g, "'");
}

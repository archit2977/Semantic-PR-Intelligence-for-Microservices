import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type {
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

export async function analyzePullRequest(request: AnalyzeRequest): Promise<AnalyzeResult> {
  const repoPath = path.resolve(request.repoPath);
  await assertGitRepo(repoPath);

  const nameStatus = await git(repoPath, ["diff", "--name-status", `${request.baseRef}...${request.compareRef}`]);
  const numstat = await git(repoPath, ["diff", "--numstat", `${request.baseRef}...${request.compareRef}`]);
  const changedPaths = parseNameStatus(nameStatus);
  const stats = parseNumstat(numstat);

  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const risks: RiskFinding[] = [];
  const changedFiles: ChangedFile[] = [];

  addNode(nodes, {
    id: "pr",
    label: "PR Changes",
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

    const fileNodeId = nodeId("file", filePath);
    addNode(nodes, {
      id: fileNodeId,
      label: path.basename(filePath),
      type: "file",
      changed: true,
      risk: fileRisk,
      filePath,
      reasons
    });
    edges.push({ source: "pr", target: fileNodeId, relation: "changes" });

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
    edges.push({ source: fileNodeId, target: semanticNodeId, relation: "changes" });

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

    for (const finding of findRisks(filePath, content, fileRisk)) {
      risks.push(finding);
    }
  }

  const sortedFiles = changedFiles.sort((a, b) => riskRank[b.risk] - riskRank[a.risk]);
  const nodeList = Array.from(nodes.values());
  const summary = summarize(sortedFiles, risks);
  const mermaid = toMermaid(nodeList, edges);

  return {
    repoPath,
    baseRef: request.baseRef,
    compareRef: request.compareRef,
    changedFiles: sortedFiles,
    nodes: nodeList,
    edges,
    risks: risks.sort((a, b) => riskRank[b.level] - riskRank[a.level]),
    summary,
    mermaid
  };
}

async function assertGitRepo(repoPath: string) {
  await access(path.join(repoPath, ".git"));
}

async function git(cwd: string, args: string[]) {
  const { stdout } = await execFileAsync("git", args, { cwd, maxBuffer: 1024 * 1024 * 20 });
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
  if (/@RestController|@Controller/.test(content) || /Controller\.java$/.test(filePath)) return { type: "controller", label: className };
  if (/@Service/.test(content) || /Service\.java$/.test(filePath)) return { type: "service", label: className };
  if (/@Repository/.test(content) || /Repository\.java$/.test(filePath)) return { type: "repository", label: className };
  if (/@KafkaListener|KafkaTemplate|spring-kafka/.test(content)) return { type: "kafka", label: className };
  if (/@FeignClient|WebClient|RestTemplate/.test(content)) return { type: "client", label: className };
  if (/schema|migration|db\/|\.sql$/i.test(filePath)) return { type: "database", label: path.basename(filePath) };
  if (/application\.(yml|yaml|properties)$|Config\.java$/.test(filePath)) return { type: "config", label: className };
  return { type: filePath.endsWith(".java") ? "unknown" : "file", label: className };
}

function scoreFileRisk(filePath: string, content: string, type: NodeType, churn: number): RiskLevel {
  if (/\.sql$|db\/migration|schema/i.test(filePath)) return "critical";
  if (/@KafkaListener|KafkaTemplate|@FeignClient/.test(content)) return "high";
  if (type === "controller" || type === "repository" || churn > 250) return "medium";
  if (type === "service" || /application\.(yml|yaml|properties)$/.test(filePath)) return "medium";
  return "low";
}

function buildReasons(filePath: string, content: string, type: NodeType, risk: RiskLevel) {
  const reasons = [`Detected as ${type}`];
  if (risk === "critical") reasons.push("Database/schema-level change");
  if (/@KafkaListener|KafkaTemplate/.test(content)) reasons.push("Kafka contract or event flow touched");
  if (/@RequestMapping|@GetMapping|@PostMapping|@PutMapping|@DeleteMapping|@PatchMapping/.test(content)) reasons.push("HTTP endpoint touched");
  if (/@FeignClient|WebClient|RestTemplate/.test(content)) reasons.push("External service call touched");
  if (/application\.(yml|yaml|properties)$/.test(filePath)) reasons.push("Runtime configuration touched");
  return reasons;
}

function inferRelations(content: string): Array<{ type: NodeType; label: string; relation: RelationType; risk: RiskLevel; reason: string }> {
  const relations: Array<{ type: NodeType; label: string; relation: RelationType; risk: RiskLevel; reason: string }> = [];
  for (const [, name] of content.matchAll(/\b([A-Z][A-Za-z0-9_]*(?:Service|Repository|Client|Producer|Consumer))\b/g)) {
    const type = name.endsWith("Repository") ? "repository" : name.endsWith("Client") ? "client" : name.endsWith("Producer") || name.endsWith("Consumer") ? "kafka" : "service";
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
  if (level === "critical") risks.push({ level, title: "Database impact", detail: "Schema or SQL changes can affect persistence and rollback.", filePath });
  if (/@KafkaListener|KafkaTemplate/.test(content)) risks.push({ level: "high", title: "Kafka/event flow touched", detail: "Review message shape, topic names, and downstream consumers.", filePath });
  if (/@FeignClient|WebClient|RestTemplate/.test(content)) risks.push({ level: "high", title: "External dependency touched", detail: "Review API contract compatibility and timeout/failure behavior.", filePath });
  if (/@PostMapping|@PutMapping|@DeleteMapping|@PatchMapping/.test(content)) risks.push({ level: "medium", title: "Mutating endpoint touched", detail: "Review request validation, authorization, and response compatibility.", filePath });
  return risks;
}

function summarize(files: ChangedFile[], risks: RiskFinding[]) {
  if (files.length === 0) return "No changed files were found for the selected comparison.";
  const highRiskCount = risks.filter((risk) => riskRank[risk.level] >= riskRank.high).length;
  const topTypes = files.slice(0, 3).map((file) => file.path).join(", ");
  return `This PR changes ${files.length} file${files.length === 1 ? "" : "s"}. Highest attention areas: ${topTypes}. ${highRiskCount} high-risk signal${highRiskCount === 1 ? "" : "s"} detected.`;
}

function toMermaid(nodes: GraphNode[], edges: GraphEdge[]) {
  const lines = ["graph LR"];
  for (const node of nodes) {
    lines.push(`  ${safeId(node.id)}["${escapeLabel(node.label)}"]:::${nodeClass(node)}`);
  }
  for (const edge of edges) {
    lines.push(`  ${safeId(edge.source)} -->|${edge.relation}| ${safeId(edge.target)}`);
  }
  lines.push("  classDef pr fill:#111827,stroke:#111827,color:#fff;");
  lines.push("  classDef low fill:#ecfdf5,stroke:#059669,color:#111827;");
  lines.push("  classDef medium fill:#fffbeb,stroke:#d97706,color:#111827;");
  lines.push("  classDef high fill:#fff1f2,stroke:#e11d48,color:#111827;");
  lines.push("  classDef critical fill:#450a0a,stroke:#ef4444,color:#fff;");
  return lines.join("\n");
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

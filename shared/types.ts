export type NodeType =
  | "pr"
  | "file"
  | "controller"
  | "service"
  | "repository"
  | "kafka"
  | "client"
  | "database"
  | "config"
  | "model"
  | "test"
  | "docs"
  | "deployment"
  | "unknown";

export type RiskLevel = "low" | "medium" | "high" | "critical";

export type RelationType =
  | "changes"
  | "calls"
  | "uses"
  | "publishes"
  | "consumes"
  | "reads"
  | "writes"
  | "configures";

export type GraphNode = {
  id: string;
  label: string;
  type: NodeType;
  changed: boolean;
  risk: RiskLevel;
  filePath?: string;
  reasons: string[];
};

export type GraphEdge = {
  source: string;
  target: string;
  relation: RelationType;
};

export type ChangedFile = {
  path: string;
  additions: number;
  deletions: number;
  risk: RiskLevel;
  reasons: string[];
};

export type RiskFinding = {
  level: RiskLevel;
  title: string;
  detail: string;
  filePath?: string;
};

export type AiInsights = {
  mode: "heuristic" | "ollama";
  executiveSummary: string;
  reviewerFocus: string[];
  architectureImpact: string[];
  riskyFiles: Array<{
    file: string;
    reason: string;
    severity: RiskLevel;
  }>;
  questionsForAuthor: string[];
  rollbackRisks: string[];
};

export type AnalyzeRequest = {
  repoPath?: string;
  baseRef?: string;
  compareRef?: string;
  githubPrUrl?: string;
  githubToken?: string;
};

export type AnalyzeResult = {
  repoPath: string;
  baseRef: string;
  compareRef: string;
  source: "local" | "github";
  github?: {
    owner: string;
    repo: string;
    pullNumber: number;
    url: string;
    baseRef: string;
    headRef: string;
  };
  changedFiles: ChangedFile[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  risks: RiskFinding[];
  summary: string;
  insights: AiInsights;
  mermaid: string;
};

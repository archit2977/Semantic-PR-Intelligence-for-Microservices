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

export type AnalyzeRequest = {
  repoPath: string;
  baseRef: string;
  compareRef: string;
};

export type AnalyzeResult = {
  repoPath: string;
  baseRef: string;
  compareRef: string;
  changedFiles: ChangedFile[];
  nodes: GraphNode[];
  edges: GraphEdge[];
  risks: RiskFinding[];
  summary: string;
  mermaid: string;
};

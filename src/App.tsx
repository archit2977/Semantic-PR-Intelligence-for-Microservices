import { PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import mermaid from "mermaid";
import type { AnalyzeResult, GraphEdge, GraphNode, NodeType, RiskLevel } from "../shared/types";

const defaultRepoPath = "C:\\Users\\archi\\PR_VISUAL\\Semantic-PR-Intelligence-for-Microservices";

mermaid.initialize({
  startOnLoad: false,
  securityLevel: "loose",
  theme: "base",
  themeVariables: {
    fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
    primaryColor: "#f8fafc",
    primaryTextColor: "#111827",
    lineColor: "#64748b"
  }
});

export default function App() {
  const [mode, setMode] = useState<"github" | "local">("github");
  const [githubPrUrl, setGithubPrUrl] = useState("https://github.com/TB-Stealth-App/touchbase-core/pull/2");
  const [githubToken, setGithubToken] = useState("");
  const [repoPath, setRepoPath] = useState(defaultRepoPath);
  const [baseRef, setBaseRef] = useState("main");
  const [compareRef, setCompareRef] = useState("HEAD");
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [selectedRisk, setSelectedRisk] = useState<RiskLevel | "all">("all");

  async function analyze() {
    setIsLoading(true);
    setError("");
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "github"
            ? { githubPrUrl, githubToken: githubToken.trim() || undefined }
            : { repoPath, baseRef, compareRef }
        )
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Analysis failed.");
      setResult(payload);
      setSelectedRisk("all");
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : "Analysis failed.");
    } finally {
      setIsLoading(false);
    }
  }

  const riskCounts = useMemo(() => {
    const counts: Record<RiskLevel, number> = { low: 0, medium: 0, high: 0, critical: 0 };
    for (const file of result?.changedFiles ?? []) counts[file.risk] += 1;
    return counts;
  }, [result]);

  const topChangedNodes = useMemo(() => {
    return (result?.nodes ?? [])
      .filter((node) => node.changed && node.type !== "file" && node.type !== "pr")
      .slice(0, 6);
  }, [result]);

  const filteredFiles = useMemo(() => {
    const files = result?.changedFiles ?? [];
    return selectedRisk === "all" ? files : files.filter((file) => file.risk === selectedRisk);
  }, [result, selectedRisk]);

  const filteredRisks = useMemo(() => {
    const risks = result?.risks ?? [];
    return selectedRisk === "all" ? risks : risks.filter((risk) => risk.level === selectedRisk);
  }, [result, selectedRisk]);

  const filteredNodes = useMemo(() => {
    const nodes = result?.nodes ?? [];
    return selectedRisk === "all" ? nodes : nodes.filter((node) => node.type === "pr" || node.risk === selectedRisk || (node.changed && node.risk === selectedRisk));
  }, [result, selectedRisk]);

  const filteredChart = useMemo(() => {
    if (!result) return "";
    return buildClientMermaid(result.nodes, result.edges, selectedRisk);
  }, [result, selectedRisk]);

  return (
    <main className="app-shell">
      <section className="topbar">
        <div>
          <p className="eyebrow">GitHub PR intelligence</p>
          <h1>Semantic PR Intelligence</h1>
        </div>
        <button className="primary-action" onClick={analyze} disabled={isLoading}>
          {isLoading ? "Analyzing" : "Analyze PR"}
        </button>
      </section>

      <section className="mode-switch" aria-label="Analysis mode">
        <button className={mode === "github" ? "active" : ""} type="button" onClick={() => setMode("github")}>GitHub PR</button>
        <button className={mode === "local" ? "active" : ""} type="button" onClick={() => setMode("local")}>Local refs</button>
      </section>

      <section className="controls" aria-label="PR comparison controls">
        {mode === "github" ? (
          <>
            <label className="wide-control">
              GitHub pull request URL
              <input value={githubPrUrl} onChange={(event) => setGithubPrUrl(event.target.value)} placeholder="https://github.com/org/repo/pull/123" />
            </label>
            <label>
              PAT optional
              <input value={githubToken} onChange={(event) => setGithubToken(event.target.value)} placeholder="Private repo token" type="password" />
            </label>
          </>
        ) : (
          <>
            <label>
              Repository path
              <input value={repoPath} onChange={(event) => setRepoPath(event.target.value)} />
            </label>
            <label>
              Base
              <input value={baseRef} onChange={(event) => setBaseRef(event.target.value)} />
            </label>
            <label>
              Compare
              <input value={compareRef} onChange={(event) => setCompareRef(event.target.value)} />
            </label>
          </>
        )}
      </section>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="summary-band hero-panel">
        <div className="summary-main">
          <p className="eyebrow">Reviewer brief</p>
          <p className="summary-copy">{result?.summary ?? "Paste a GitHub PR URL or compare local refs to generate an impact graph."}</p>
          {result?.github ? <p className="source-copy">{result.github.owner}/{result.github.repo} #{result.github.pullNumber}: {result.github.baseRef} {"->"} {result.github.headRef}</p> : null}
        </div>
        <div className="risk-strip" aria-label="Risk counts">
          <button className={`risk-filter all ${selectedRisk === "all" ? "active" : ""}`} type="button" onClick={() => setSelectedRisk("all")}>
            <span>All</span>
            <strong>{result?.changedFiles.length ?? 0}</strong>
          </button>
          <RiskPill level="critical" count={riskCounts.critical} selected={selectedRisk === "critical"} onSelect={setSelectedRisk} />
          <RiskPill level="high" count={riskCounts.high} selected={selectedRisk === "high"} onSelect={setSelectedRisk} />
          <RiskPill level="medium" count={riskCounts.medium} selected={selectedRisk === "medium"} onSelect={setSelectedRisk} />
          <RiskPill level="low" count={riskCounts.low} selected={selectedRisk === "low"} onSelect={setSelectedRisk} />
        </div>
      </section>

      {result ? (
        <section className="insight-strip" aria-label="PR insight chips">
          <InsightChip label="Filtered files" value={filteredFiles.length.toString()} />
          <InsightChip label="Visible nodes" value={filteredNodes.length.toString()} />
          <InsightChip label="Graph edges" value={result.edges.length.toString()} />
          <InsightChip label="Insight mode" value={result.insights.mode} />
          <InsightChip label="Top change" value={topChangedNodes[0]?.label ?? "None"} wide />
        </section>
      ) : null}

      {result ? <InsightsPanel result={result} /> : null}

      <section className="workspace-grid">
        <aside className="panel">
          <div className="panel-heading">
            <h2>Changed Files</h2>
            <span>{filteredFiles.length}</span>
          </div>
          <div className="file-list">
            {filteredFiles.map((file) => (
              <article className="file-row" key={file.path}>
                <div>
                  <strong>{file.path}</strong>
                  <p>+{file.additions} / -{file.deletions}</p>
                  <small>{file.reasons.join(" | ")}</small>
                </div>
                <span className={`risk-badge ${file.risk}`}>{file.risk}</span>
              </article>
            ))}
          </div>
        </aside>

        <section className="graph-stage">
          <div className="panel-heading">
            <div>
              <h2>PR Impact Graph</h2>
              <p className="panel-subtitle">{selectedRisk === "all" ? "Showing all impact signals." : `Showing ${selectedRisk} impact only.`} Drag to pan and zoom.</p>
            </div>
            <span>{result ? `${filteredNodes.length} visible` : "Mermaid"}</span>
          </div>
          {result ? <MermaidGraph chart={filteredChart} nodes={filteredNodes} selectedRisk={selectedRisk} /> : <EmptyGraph />}
        </section>

        <aside className="panel">
          <div className="panel-heading">
            <h2>Risk Focus</h2>
            <span>{filteredRisks.length}</span>
          </div>
          <div className="risk-list">
            {filteredRisks.map((risk, index) => (
              <article className="risk-row" key={`${risk.title}-${index}`}>
                <span className={`risk-badge ${risk.level}`}>{risk.level}</span>
                <strong>{risk.title}</strong>
                <p>{risk.detail}</p>
                {risk.filePath ? <small>{risk.filePath}</small> : null}
              </article>
            ))}
          </div>
        </aside>
      </section>
    </main>
  );
}

function InsightsPanel({ result }: { result: AnalyzeResult }) {
  return (
    <section className="ai-panel">
      <div className="ai-summary">
        <p className="eyebrow">Change insights</p>
        <h2>{result.insights.executiveSummary}</h2>
      </div>
      <InsightList title="Reviewer Focus" items={result.insights.reviewerFocus} />
      <InsightList title="Architecture Impact" items={result.insights.architectureImpact} />
      <InsightList title="Questions" items={result.insights.questionsForAuthor} />
    </section>
  );
}

function InsightList({ title, items }: { title: string; items: string[] }) {
  return (
    <article className="ai-card">
      <strong>{title}</strong>
      <ul>
        {items.map((item) => <li key={item}>{item}</li>)}
      </ul>
    </article>
  );
}

function MermaidGraph({ chart, nodes, selectedRisk }: { chart: string; nodes: GraphNode[]; selectedRisk: RiskLevel | "all" }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(0.82);
  const [offset, setOffset] = useState({ x: 18, y: 18 });
  const [isPanning, setIsPanning] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const dragRef = useRef({ pointerId: 0, startX: 0, startY: 0, originX: 0, originY: 0 });

  useEffect(() => {
    let cancelled = false;
    async function render() {
      if (!containerRef.current) return;
      const id = `graph-${crypto.randomUUID()}`;
      const { svg } = await mermaid.render(id, chart);
      if (!cancelled && containerRef.current) {
        containerRef.current.innerHTML = svg;
        const svgElement = containerRef.current.querySelector("svg");
        svgElement?.removeAttribute("height");
        svgElement?.removeAttribute("width");
      }
    }
    render();
    return () => {
      cancelled = true;
    };
  }, [chart]);

  function zoomBy(delta: number) {
    setZoom((current) => clamp(Number((current + delta).toFixed(2)), 0.25, 2.5));
  }

  function resetView() {
    setZoom(0.82);
    setOffset({ x: 18, y: 18 });
  }

  function fitView() {
    const viewport = viewportRef.current;
    const graph = containerRef.current?.querySelector("svg");
    if (!viewport || !graph) return;
    const graphBox = graph.getBoundingClientRect();
    const viewportBox = viewport.getBoundingClientRect();
    const nextZoom = clamp(Math.min((viewportBox.width - 72) / graphBox.width * zoom, (viewportBox.height - 72) / graphBox.height * zoom), 0.18, 1.2);
    setZoom(Number(nextZoom.toFixed(2)));
    setOffset({ x: 28, y: 28 });
  }

  function onPointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y
    };
    event.currentTarget.setPointerCapture(event.pointerId);
    setIsPanning(true);
  }

  function onPointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!isPanning || event.pointerId !== dragRef.current.pointerId) return;
    setOffset({
      x: dragRef.current.originX + event.clientX - dragRef.current.startX,
      y: dragRef.current.originY + event.clientY - dragRef.current.startY
    });
  }

  function onPointerUp(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerId !== dragRef.current.pointerId) return;
    setIsPanning(false);
  }

  return (
    <div className={`graph-explorer ${isFullscreen ? "fullscreen" : ""}`}>
      <div className="graph-toolbar">
        <div className="zoom-cluster">
          <button type="button" onClick={() => zoomBy(-0.12)} aria-label="Zoom out">-</button>
          <input
            aria-label="Graph zoom"
            min="0.25"
            max="2.5"
            step="0.05"
            type="range"
            value={zoom}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
          <button type="button" onClick={() => zoomBy(0.12)} aria-label="Zoom in">+</button>
          <strong>{Math.round(zoom * 100)}%</strong>
        </div>
        <div className="toolbar-actions">
          <button type="button" onClick={fitView}>Fit</button>
          <button type="button" onClick={resetView}>Reset</button>
          <button type="button" onClick={() => setIsFullscreen((current) => !current)}>
            {isFullscreen ? "Exit" : "Focus"}
          </button>
        </div>
      </div>

      <div
        className={`graph-viewport ${isPanning ? "is-panning" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        ref={viewportRef}
      >
        <div
          className="mermaid-output"
          ref={containerRef}
          style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }}
        />
      </div>

      <div className="graph-footer">
        <div className="legend">
          <span><i className="legend-dot critical" /> Critical</span>
          <span><i className="legend-dot high" /> High</span>
          <span><i className="legend-dot medium" /> Medium</span>
          <span><i className="legend-dot low" /> Low</span>
        </div>
        <span>{nodes.filter((node) => node.changed).length} changed nodes {selectedRisk !== "all" ? `in ${selectedRisk}` : ""}</span>
      </div>
    </div>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function InsightChip({ label, value, wide = false }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={`insight-chip ${wide ? "wide" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function RiskPill({ level, count, selected, onSelect }: { level: RiskLevel; count: number; selected: boolean; onSelect: (level: RiskLevel) => void }) {
  return (
    <button className={`risk-filter ${level} ${selected ? "active" : ""}`} type="button" onClick={() => onSelect(level)}>
      <span>{level}</span>
      <strong>{count}</strong>
    </button>
  );
}

function buildClientMermaid(nodes: GraphNode[], edges: GraphEdge[], selectedRisk: RiskLevel | "all") {
  const visibleNodes = pickClientNodes(nodes, edges, selectedRisk);
  const visibleIds = new Set(visibleNodes.map((node) => node.id));
  const visibleEdges = edges.filter((edge) => visibleIds.has(edge.source) && visibleIds.has(edge.target) && edge.source !== edge.target);
  const groups: NodeType[] = ["pr", "controller", "service", "repository", "database", "client", "kafka", "config", "deployment", "model", "test", "docs", "unknown", "file"];
  const lines = ["flowchart LR"];

  for (const group of groups) {
    const groupNodes = visibleNodes.filter((node) => node.type === group);
    if (groupNodes.length === 0) continue;
    if (group !== "pr") lines.push(`  subgraph ${safeId(group)}Group["${groupLabel(group)}"]`);
    for (const node of groupNodes) {
      const marker = node.changed ? "* " : "";
      lines.push(`    ${safeId(node.id)}["${marker}${escapeLabel(node.label)}"]:::${node.type === "pr" ? "pr" : node.risk}`);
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

function pickClientNodes(nodes: GraphNode[], edges: GraphEdge[], selectedRisk: RiskLevel | "all") {
  const riskRank: Record<RiskLevel, number> = { low: 1, medium: 2, high: 3, critical: 4 };
  const keep = new Set<string>(["pr"]);
  const sorted = [...nodes].sort((a, b) => riskRank[b.risk] - riskRank[a.risk]);
  for (const node of sorted) {
    if (node.type === "file") continue;
    if (selectedRisk !== "all" && node.type !== "pr" && node.risk !== selectedRisk) continue;
    if (node.changed || selectedRisk !== "all" || riskRank[node.risk] >= riskRank.medium) keep.add(node.id);
    if (keep.size >= (selectedRisk === "all" ? 90 : 70)) break;
  }
  for (const edge of edges) {
    const source = nodes.find((node) => node.id === edge.source);
    const target = nodes.find((node) => node.id === edge.target);
    if (selectedRisk !== "all" && source?.type !== "pr" && target?.type !== "pr" && source?.risk !== selectedRisk && target?.risk !== selectedRisk) continue;
    if (keep.has(edge.source) && (selectedRisk === "all" || target?.type === "pr" || target?.risk === selectedRisk)) keep.add(edge.target);
    if (keep.has(edge.target) && (selectedRisk === "all" || source?.type === "pr" || source?.risk === selectedRisk)) keep.add(edge.source);
  }
  return nodes.filter((node) => keep.has(node.id) && (selectedRisk === "all" || node.type === "pr" || node.risk === selectedRisk));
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

function safeId(value: string) {
  return value.replace(/[^A-Za-z0-9_]/g, "_");
}

function escapeLabel(value: string) {
  return value.replace(/"/g, "'");
}

function EmptyGraph() {
  return (
    <div className="empty-graph">
      <div className="node-demo source">PR</div>
      <div className="edge-demo" />
      <div className="node-demo changed">Controller</div>
      <div className="edge-demo" />
      <div className="node-demo risk">Kafka</div>
    </div>
  );
}

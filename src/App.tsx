import { useEffect, useMemo, useRef, useState } from "react";
import mermaid from "mermaid";
import type { AnalyzeResult, RiskLevel } from "../shared/types";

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
  const [repoPath, setRepoPath] = useState(defaultRepoPath);
  const [baseRef, setBaseRef] = useState("main");
  const [compareRef, setCompareRef] = useState("HEAD");
  const [result, setResult] = useState<AnalyzeResult | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  async function analyze() {
    setIsLoading(true);
    setError("");
    try {
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoPath, baseRef, compareRef })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error ?? "Analysis failed.");
      setResult(payload);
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

  return (
    <main className="app-shell">
      <section className="topbar">
        <div>
          <p className="eyebrow">Local MVP</p>
          <h1>Semantic PR Intelligence</h1>
        </div>
        <button className="primary-action" onClick={analyze} disabled={isLoading}>
          {isLoading ? "Analyzing" : "Analyze PR"}
        </button>
      </section>

      <section className="controls" aria-label="PR comparison controls">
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
      </section>

      {error ? <div className="error-banner">{error}</div> : null}

      <section className="summary-band">
        <div>
          <p className="eyebrow">Reviewer brief</p>
          <p className="summary-copy">{result?.summary ?? "Choose a local repository and compare refs to generate an impact graph."}</p>
        </div>
        <div className="risk-strip" aria-label="Risk counts">
          <RiskPill level="critical" count={riskCounts.critical} />
          <RiskPill level="high" count={riskCounts.high} />
          <RiskPill level="medium" count={riskCounts.medium} />
          <RiskPill level="low" count={riskCounts.low} />
        </div>
      </section>

      <section className="workspace-grid">
        <aside className="panel">
          <div className="panel-heading">
            <h2>Changed Files</h2>
            <span>{result?.changedFiles.length ?? 0}</span>
          </div>
          <div className="file-list">
            {(result?.changedFiles ?? []).map((file) => (
              <article className="file-row" key={file.path}>
                <div>
                  <strong>{file.path}</strong>
                  <p>+{file.additions} / -{file.deletions}</p>
                </div>
                <span className={`risk-badge ${file.risk}`}>{file.risk}</span>
              </article>
            ))}
          </div>
        </aside>

        <section className="graph-stage">
          <div className="panel-heading">
            <h2>PR Impact Graph</h2>
            <span>{result ? `${result.nodes.length} nodes` : "Mermaid"}</span>
          </div>
          {result ? <MermaidGraph chart={result.mermaid} /> : <EmptyGraph />}
        </section>

        <aside className="panel">
          <div className="panel-heading">
            <h2>Risk Focus</h2>
            <span>{result?.risks.length ?? 0}</span>
          </div>
          <div className="risk-list">
            {(result?.risks ?? []).map((risk, index) => (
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

function MermaidGraph({ chart }: { chart: string }) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function render() {
      if (!containerRef.current) return;
      const id = `graph-${crypto.randomUUID()}`;
      const { svg } = await mermaid.render(id, chart);
      if (!cancelled && containerRef.current) containerRef.current.innerHTML = svg;
    }
    render();
    return () => {
      cancelled = true;
    };
  }, [chart]);

  return <div className="mermaid-output" ref={containerRef} />;
}

function RiskPill({ level, count }: { level: RiskLevel; count: number }) {
  return (
    <div className={`risk-pill ${level}`}>
      <span>{level}</span>
      <strong>{count}</strong>
    </div>
  );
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

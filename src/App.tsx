import { PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import mermaid from "mermaid";
import type { AnalyzeResult, GraphNode, RiskLevel } from "../shared/types";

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

  const topChangedNodes = useMemo(() => {
    return (result?.nodes ?? [])
      .filter((node) => node.changed && node.type !== "file" && node.type !== "pr")
      .slice(0, 6);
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

      {result ? (
        <section className="insight-strip" aria-label="PR insight chips">
          <InsightChip label="Changed files" value={result.changedFiles.length.toString()} />
          <InsightChip label="Graph nodes" value={result.nodes.length.toString()} />
          <InsightChip label="Graph edges" value={result.edges.length.toString()} />
          <InsightChip label="Top change" value={topChangedNodes[0]?.label ?? "None"} wide />
        </section>
      ) : null}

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
              <p className="panel-subtitle">Drag to pan. Use zoom controls to inspect flow.</p>
            </div>
            <span>{result ? `${result.nodes.length} nodes` : "Mermaid"}</span>
          </div>
          {result ? <MermaidGraph chart={result.mermaid} nodes={result.nodes} /> : <EmptyGraph />}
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

function MermaidGraph({ chart, nodes }: { chart: string; nodes: GraphNode[] }) {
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
        <span>{nodes.filter((node) => node.changed).length} changed nodes</span>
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

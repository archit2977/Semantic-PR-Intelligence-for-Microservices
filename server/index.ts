import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzePullRequest } from "./analyzer";
import type { AnalyzeRequest } from "../shared/types";

const app = express();
const port = Number(process.env.PORT ?? 3001);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

app.use(express.json({ limit: "1mb" }));

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

app.post("/api/analyze", async (request, response) => {
  try {
    const body = request.body as Partial<AnalyzeRequest>;
    if (!body.repoPath || !body.baseRef || !body.compareRef) {
      response.status(400).json({ error: "repoPath, baseRef, and compareRef are required." });
      return;
    }

    const result = await analyzePullRequest({
      repoPath: body.repoPath,
      baseRef: body.baseRef,
      compareRef: body.compareRef
    });
    response.json(result);
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Unexpected analysis failure."
    });
  }
});

app.use(express.static(path.join(__dirname, "../client")));

app.listen(port, () => {
  console.log(`PR Visualizer API listening on http://127.0.0.1:${port}`);
});

# Semantic PR Intelligence for Microservices

Local-first MVP for visualizing pull request impact in Java/Spring Boot microservice repositories.

## What it does today

- Compares two git refs in a local repository.
- Reads changed files, additions, and deletions.
- Detects likely Spring components such as controllers, services, repositories, Kafka code, clients, config, and SQL/schema changes.
- Builds an in-memory impact graph.
- Generates a Mermaid PR impact diagram.
- Shows reviewer summary, changed files, and risk findings in a React UI.

## Run locally

```bash
npm install
npm run dev
```

Open:

```text
http://127.0.0.1:5173
```

The API runs on:

```text
http://127.0.0.1:3001
```

## How to analyze a repo

Enter:

```text
Repository path: C:\path\to\your\java-service
Base: main
Compare: feature-branch
```

The app runs a local comparison equivalent to:

```bash
git diff main...feature-branch
```

## MVP limitations

- Heuristic analysis only; no full AST yet.
- Java/Spring naming and annotation conventions are prioritized.
- No GitHub App or Action yet.
- No persistence; graph is generated in memory per analysis.

## Good next steps

- Add tree-sitter or JavaParser-backed method/class extraction.
- Add GitHub Action that posts Mermaid into PR comments.
- Add a GitHub App for org-level installation.
- Move from Mermaid to React Flow once the graph needs interaction.

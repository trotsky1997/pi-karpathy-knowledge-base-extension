import type {
  ArtifactRecord,
  HealthFixReport,
  HealthCheckReport,
  KnowledgeBasePaths,
  KnowledgeBaseStatus,
  SearchHit,
  SearchHandoffResult,
  SearchScope,
  SourceRecord,
} from "./types.js";

function formatSourceLine(source: SourceRecord): string {
  const extras: string[] = [`${source.kind}`, source.reference];
  if (source.rawPath) extras.push(`raw: ${source.rawPath}`);
  if (source.tags.length > 0) extras.push(`tags: ${source.tags.join(", ")}`);
  return `- ${source.id}: ${source.title} (${extras.join(" | ")})`;
}

function formatArtifactLine(artifact: ArtifactRecord): string {
  const extras: string[] = [];
  if (artifact.artifactType) extras.push(artifact.artifactType);
  if (artifact.sourceIds.length > 0) extras.push(`sources: ${artifact.sourceIds.join(", ")}`);
  return `- ${artifact.id}: ${artifact.location}/${artifact.path}${extras.length > 0 ? ` (${extras.join(" | ")})` : ""}`;
}

export function getStatusLabel(status: KnowledgeBaseStatus): string | undefined {
  if (!status.configured) return undefined;
  return `kb:${status.counts.sources}s/${status.counts.artifacts}a`;
}

export function getSchemaText(paths: KnowledgeBasePaths): string {
  return [
    "# Knowledge Base Schema",
    "",
    "This knowledge base follows a Karpathy-style manual-ingest and incremental-compilation workflow.",
    "",
    "## Directory Contract",
    `- \`${paths.rawDir}/\` stores raw source material: clipped articles, papers, repos, datasets, images, CSVs, and supporting files.`,
    `- \`${paths.wikiDir}/\` stores compiled markdown wiki notes, concept pages, summaries, and cross-linked research notes.`,
    `- \`${paths.outputDir}/\` stores durable deliverables such as reports, Marp slide decks, and other markdown-first outputs.`,
    "",
    "## Working Style",
    "- Ingest is manual and source-by-source. Do not assume a fully autonomous pipeline.",
    "- Prefer a simple nested directory of `.md`, `.png`, and a few `.csv` / `.py` files over a heavyweight database or RAG stack.",
    "- Treat the wiki as incrementally compiled from raw sources. New documents should be filed into the existing structure instead of creating disconnected notes.",
    "- The LLM should keep this schema up to date whenever the structure or conventions evolve.",
    "",
    "## Agent Expectations",
    "- Register important sources in the KB index once they become part of the project knowledge base.",
    "- Save enduring notes back into the wiki instead of leaving them only in chat.",
    "- Save presentation-ready or query-specific outputs into the output directory so future work can build on them.",
    "- Use source IDs and artifact links to preserve traceability between raw sources and derived notes.",
    "",
    "## Scale Assumption",
    "- This repo is expected to remain small enough that strong summaries, index files, and selective file reads can work before fancy retrieval systems become necessary.",
  ].join("\n");
}

export function getWidgetLines(status: KnowledgeBaseStatus): string[] | undefined {
  if (!status.configured || !status.paths) return undefined;

  const lines = [
    `KB ${status.paths.rootDir}`,
    `Sources ${status.counts.sources} | Artifacts ${status.counts.artifacts}`,
  ];

  const latestArtifact = status.recentArtifacts[0];
  if (latestArtifact) {
    lines.push(`Latest ${latestArtifact.location}/${latestArtifact.path}`);
  }

  return lines;
}

export function getContextMessage(status: KnowledgeBaseStatus): string {
  if (!status.configured || !status.paths) return "";

  return [
    "Karpathy-style knowledge-base workflow is active for this project.",
    "",
    `KB root: ${status.paths.rootDir}`,
    `Raw sources: ${status.paths.rawDir}`,
    `Compiled wiki: ${status.paths.wikiDir}`,
    `Durable outputs: ${status.paths.outputDir}`,
    `Schema file: ${status.paths.schemaPath}`,
    "",
    "Workflow:",
    "- ingest or collect source material manually, one source at a time, then place it under raw/ when appropriate",
    "- incrementally compile enduring notes, concepts, backlinks, and linked markdown into wiki/",
    "- write reports, summaries, Marp slide drafts, and other durable outputs into output/",
    "",
    "Working norms:",
    "- `/kb-*` commands are the user-facing control surface; `kb_*` tools are the agent-facing execution surface",
    "- keep the repo simple and flat enough for direct file reads: mostly .md and images, with a few supporting .csv or .py files when useful",
    "- keep the schema updated in AGENTS.md when the directory contract or conventions change",
    "- prefer saving useful research results back into the knowledge base instead of leaving them only in chat",
    "- use kb_get_status when you need the configured paths, counts, or recent tracked items",
    "- use kb_search for local BM25 retrieval across the wiki, outputs, schema, and tracked sources",
    "- use kb_health_check for BM25-backed linting and structural cleanup suggestions",
    "- use kb_apply_health_fixes only when the user explicitly asked for repair/autofix or clearly approved cleanup",
    "- use kb_register_source after you decide a source should become part of the tracked knowledge base",
    "- use kb_write_artifact for durable markdown notes or outputs that belong in wiki/ or output/",
    "- use kb_search_handoff when a search step should become a durable dossier for larger downstream work",
    "- use kb_update_schema when you need to revise the knowledge-base schema document itself",
    "",
    `Current counts: ${status.counts.sources} sources and ${status.counts.artifacts} artifacts.`,
  ].join("\n");
}

export function getInitSummary(status: KnowledgeBaseStatus): string {
  if (!status.configured || !status.paths) {
    return "# Knowledge base setup failed\n\nThe workspace is still not configured.";
  }

  return [
    "# Knowledge base ready",
    "",
    `- kb root: ${status.paths.rootDir}`,
    `- raw: ${status.paths.rawDir}`,
    `- wiki: ${status.paths.wikiDir}`,
    `- output: ${status.paths.outputDir}`,
    `- schema: ${status.paths.schemaPath}`,
    `- config: ${status.paths.configPath}`,
    `- index: ${status.paths.indexPath}`,
    "",
    "## Next steps",
    "",
    "1. Put collected source material under raw/ or keep using your existing ingest tools.",
    "2. Ask the agent to track durable sources in the KB index when they become important to ongoing work.",
    "3. Keep `AGENTS.md` current if you change the wiki structure or filing conventions.",
    "4. Ask the agent to synthesize notes into wiki/ and deliverables into output/.",
  ].join("\n");
}

export function getHelpText(status: KnowledgeBaseStatus): string {
  const pathLines = status.configured && status.paths
    ? [
        `- kb root: ${status.paths.rootDir}`,
        `- raw: ${status.paths.rawDir}`,
        `- wiki: ${status.paths.wikiDir}`,
        `- output: ${status.paths.outputDir}`,
      ]
    : ["- not initialized yet; run `/kb-init`"];

  return [
    "# pi-karpathy-knowledge-base-extension",
    "",
    "A Karpathy-style markdown knowledge-base workflow for Pi.",
    "",
    "## User Commands",
    "- `/kb-init [path]` - create or refresh the knowledge-base scaffold",
    "- `/kb-status` - show the current KB config, paths, and tracked counts",
    "- `/kb-help` - show this guide",
    "- `/kb-search <query>` - run BM25 search across the local KB",
    "- `/kb-health [--limit N]` - run BM25-backed health checks",
    "- `/kb-health --fix [--limit N] [--dry-run]` - apply conservative automatic fixes",
    "- `/kb-search-handoff <query>` - save a durable BM25 search dossier into output/",
    "",
    "## Agent Tools",
    "- `kb_get_status` - fetch KB config, paths, counts, and recent tracked items",
    "- `kb_search` - run BM25 search across the local KB",
    "- `kb_health_check` - run BM25-backed linting and cleanup checks",
    "- `kb_search_handoff` - write a durable search dossier into `output/`",
    "",
    "## Current paths",
    ...pathLines,
    ...(status.configured && status.paths ? [`- schema: ${status.paths.schemaPath}`] : []),
    "",
    "## Workflow",
    "- collect sources with your preferred external tools",
    "- add them manually and incrementally instead of assuming full autonomy from the start",
    "- place raw material under `raw/` when it belongs in the project KB",
    "- compile evergreen notes and concept pages into `wiki/`",
    "- write reports, summaries, and presentation-ready artifacts into `output/`",
  ].join("\n");
}

export function getStatusText(status: KnowledgeBaseStatus): string {
  if (!status.configured || !status.paths) {
    return [
      "# Knowledge base status",
      "",
      "The knowledge base is not initialized yet.",
      "",
      "Run `/kb-init` to create:",
      "- `knowledge-base/raw/`",
      "- `knowledge-base/wiki/`",
      "- `knowledge-base/output/`",
      "- `knowledge-base/AGENTS.md`",
      "- `.pi/karpathy-kb/config.json`",
      "- `.pi/karpathy-kb/index.json`",
    ].join("\n");
  }

  const recentSources = status.recentSources.length > 0
    ? status.recentSources.map(formatSourceLine)
    : ["- none yet"];
  const recentArtifacts = status.recentArtifacts.length > 0
    ? status.recentArtifacts.map(formatArtifactLine)
    : ["- none yet"];

  return [
    "# Knowledge base status",
    "",
    `- kb root: ${status.paths.rootDir}`,
    `- raw: ${status.paths.rawDir}`,
    `- wiki: ${status.paths.wikiDir}`,
    `- output: ${status.paths.outputDir}`,
    `- schema: ${status.paths.schemaPath}`,
    `- config: ${status.paths.configPath}`,
    `- index: ${status.paths.indexPath}`,
    `- tracked sources: ${status.counts.sources}`,
    `- tracked artifacts: ${status.counts.artifacts}`,
    "",
    "## Recent sources",
    ...recentSources,
    "",
    "## Recent artifacts",
    ...recentArtifacts,
  ].join("\n");
}

function formatSearchHit(hit: SearchHit): string {
  const parts: string[] = [hit.kind, `score ${hit.score.toFixed(2)}`];
  if (hit.location) parts.push(hit.location);
  if (!hit.tracked) parts.push("untracked");
  const header = `- ${hit.title} (${parts.join(" | ")})`;
  const path = hit.path ? `  path: ${hit.path}` : hit.reference ? `  ref: ${hit.reference}` : undefined;
  const snippet = hit.snippet ? `  snippet: ${hit.snippet}` : undefined;
  return [header, path, snippet].filter(Boolean).join("\n");
}

export function getSearchText(query: string, scope: SearchScope, hits: SearchHit[]): string {
  if (hits.length === 0) {
    return [
      "# Knowledge base search",
      "",
      `- query: ${query}`,
      `- scope: ${scope}`,
      "",
      "No BM25 matches found.",
    ].join("\n");
  }

  return [
    "# Knowledge base search",
    "",
    `- query: ${query}`,
    `- scope: ${scope}`,
    `- results: ${hits.length}`,
    "",
    ...hits.map(formatSearchHit),
  ].join("\n");
}

function formatHealthIssue(report: HealthCheckReport, index: number): string {
  const issue = report.issues[index];
  const parts = [`${index + 1}. [${issue.severity}] ${issue.title}`];
  parts.push(`   kind: ${issue.kind}`);
  parts.push(`   message: ${issue.message}`);
  if (issue.path) parts.push(`   path: ${issue.path}`);
  if (issue.relatedPath) parts.push(`   related: ${issue.relatedPath}`);
  if (typeof issue.score === "number") parts.push(`   bm25: ${issue.score.toFixed(2)}`);
  return parts.join("\n");
}

export function getHealthCheckText(report: HealthCheckReport): string {
  if (report.issues.length === 0) {
    return [
      "# Knowledge base health check",
      "",
      `- generated: ${report.generatedAt}`,
      "",
      "No issues found in the current BM25-backed health check.",
    ].join("\n");
  }

  return [
    "# Knowledge base health check",
    "",
    `- generated: ${report.generatedAt}`,
    `- showing: ${report.issues.length}`,
    `- total issues: ${report.totalIssues}`,
    "",
    ...report.issues.map((_issue, index) => formatHealthIssue(report, index)),
  ].join("\n");
}

function formatHealthFixAction(report: HealthFixReport, index: number): string {
  const action = report.actions[index];
  const parts = [`${index + 1}. ${action.title}`];
  parts.push(`   kind: ${action.kind}`);
  parts.push(`   path: ${action.path}`);
  parts.push(`   details: ${action.details}`);
  if (typeof action.score === "number") parts.push(`   bm25: ${action.score.toFixed(2)}`);
  return parts.join("\n");
}

export function getHealthFixText(report: HealthFixReport): string {
  if (report.actions.length === 0) {
    return [
      "# Knowledge base health autofix",
      "",
      `- generated: ${report.generatedAt}`,
      `- mode: ${report.applied ? "applied" : "dry-run"}`,
      "",
      "No conservative fixes were available.",
    ].join("\n");
  }

  return [
    "# Knowledge base health autofix",
    "",
    `- generated: ${report.generatedAt}`,
    `- mode: ${report.applied ? "applied" : "dry-run"}`,
    `- actions: ${report.totalActions}`,
    "",
    ...report.actions.map((_action, index) => formatHealthFixAction(report, index)),
  ].join("\n");
}

export function getSearchHandoffText(result: SearchHandoffResult): string {
  return [
    "# Search handoff created",
    "",
    `- query: ${result.query}`,
    `- scope: ${result.scope}`,
    `- saved to: ${result.relativePath}`,
    `- hits: ${result.hits.length}`,
    "",
    "## Suggested follow-up prompt",
    "```text",
    result.followUpPrompt,
    "```",
  ].join("\n");
}

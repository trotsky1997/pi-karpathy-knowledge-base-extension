import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@mariozechner/pi-coding-agent";
import {
  getContextMessage,
  getHealthCheckText,
  getHealthFixText,
  getHelpText,
  getInitSummary,
  getSearchHandoffText,
  getSearchText,
  getStatusLabel,
  getStatusText,
  getWidgetLines,
} from "./prompts.js";
import {
  applyHealthFixes,
  createSearchHandoff,
  healthCheckKnowledgeBase,
  searchKnowledgeBase,
} from "./search.js";
import {
  getKnowledgeBaseStatus,
  initializeKnowledgeBase,
  registerSource,
  writeSchemaDocument,
  writeArtifact,
} from "./storage.js";
import {
  KbApplyHealthFixesParamsSchema,
  KbGetStatusParamsSchema,
  KbHealthCheckParamsSchema,
  KbRegisterSourceParamsSchema,
  KbSearchParamsSchema,
  KbSearchHandoffParamsSchema,
  KbUpdateSchemaParamsSchema,
  KbWriteArtifactParamsSchema,
  type KbApplyHealthFixesParams,
  type KbGetStatusParams,
  type KbHealthCheckParams,
  type KbRegisterSourceParams,
  type KbSearchParams,
  type KbSearchHandoffParams,
  type KbUpdateSchemaParams,
  type KbWriteArtifactParams,
  type SearchScope,
} from "./types.js";

const STATUS_KEY = "karpathy-kb-status";
const WIDGET_KEY = "karpathy-kb-widget";
const CONTEXT_MESSAGE_TYPE = "karpathy-kb-context";

function parseInitArgs(args: string): { rootDir?: string } {
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  let rootDir: string | undefined;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === "--path") {
      rootDir = tokens[i + 1];
      i += 1;
      continue;
    }
    if (!token.startsWith("-") && !rootDir) {
      rootDir = token;
    }
  }

  return { rootDir };
}

function parseLimitArg(args: string): number | undefined {
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] !== "--limit") continue;
    const value = Number.parseInt(tokens[i + 1] ?? "", 10);
    if (!Number.isNaN(value) && value > 0) return value;
  }
  return undefined;
}

function parseScopeArg(args: string): SearchScope | undefined {
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  for (let i = 0; i < tokens.length; i += 1) {
    if (tokens[i] !== "--scope") continue;
    const value = tokens[i + 1];
    if (value === "all" || value === "artifacts" || value === "sources") {
      return value;
    }
  }
  return undefined;
}

function stripFlagPairs(args: string, pairFlags: string[]): string {
  const tokens = args.trim().split(/\s+/).filter(Boolean);
  const cleaned: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (pairFlags.includes(token)) {
      i += 1;
      continue;
    }
    if (token === "--fix" || token === "--dry-run") {
      continue;
    }
    cleaned.push(token);
  }

  return cleaned.join(" ").trim();
}

function parseSearchCommandArgs(args: string): {
  query: string;
  scope: SearchScope;
  limit?: number;
} {
  return {
    query: stripFlagPairs(args, ["--scope", "--limit"]),
    scope: parseScopeArg(args) ?? "all",
    limit: parseLimitArg(args),
  };
}

function parseHealthCommandArgs(args: string): {
  limit?: number;
  fix: boolean;
  dryRun: boolean;
} {
  return {
    limit: parseLimitArg(args),
    fix: args.includes("--fix"),
    dryRun: args.includes("--dry-run"),
  };
}

async function openMarkdown(
  ctx: ExtensionCommandContext | ExtensionContext,
  title: string,
  content: string,
): Promise<void> {
  if (ctx.hasUI) {
    await ctx.ui.editor(title, content);
    return;
  }
  ctx.ui.notify(content, "info");
}

async function refreshUi(ctx: ExtensionContext | ExtensionCommandContext): Promise<void> {
  const status = await getKnowledgeBaseStatus(ctx.cwd);
  ctx.ui.setStatus(STATUS_KEY, getStatusLabel(status));
  ctx.ui.setWidget(WIDGET_KEY, getWidgetLines(status));
}

export default function karpathyKnowledgeBase(pi: ExtensionAPI): void {
  pi.on("session_start", async (_event, ctx) => {
    await refreshUi(ctx);
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    ctx.ui.setStatus(STATUS_KEY, undefined);
    ctx.ui.setWidget(WIDGET_KEY, undefined);
  });

  pi.on("before_agent_start", async (_event, ctx) => {
    const status = await getKnowledgeBaseStatus(ctx.cwd);
    if (!status.configured) return;

    return {
      message: {
        customType: CONTEXT_MESSAGE_TYPE,
        content: getContextMessage(status),
        display: false,
      },
    };
  });

  pi.registerCommand("kb-init", {
    description: "Initialize or refresh the Karpathy-style knowledge-base workspace",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const { rootDir } = parseInitArgs(args);
      const status = await initializeKnowledgeBase(ctx.cwd, rootDir);
      await refreshUi(ctx);
      await openMarkdown(ctx, "kb init", getInitSummary(status));
    },
  });

  pi.registerCommand("kb-status", {
    description: "Show knowledge-base paths, counts, and recent tracked items",
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      const status = await getKnowledgeBaseStatus(ctx.cwd);
      await refreshUi(ctx);
      await openMarkdown(ctx, "kb status", getStatusText(status));
    },
  });

  pi.registerCommand("kb-help", {
    description: "Show help for the Karpathy-style knowledge-base workflow",
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      const status = await getKnowledgeBaseStatus(ctx.cwd);
      await openMarkdown(ctx, "kb help", getHelpText(status));
    },
  });

  pi.registerCommand("kb-search", {
    description: "Run BM25 search across the local knowledge base",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const { query, scope, limit } = parseSearchCommandArgs(args);
      if (!query) {
        ctx.ui.notify("Usage: /kb-search [--scope all|artifacts|sources] [--limit N] <query>", "warning");
        return;
      }

      const hits = await searchKnowledgeBase(ctx.cwd, query, scope, limit);
      await openMarkdown(ctx, "kb search", getSearchText(query, scope, hits));
    },
  });

  pi.registerCommand("kb-health", {
    description: "Run BM25-backed health checks over the local knowledge base",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const parsed = parseHealthCommandArgs(args);
      if (parsed.fix) {
        const report = await applyHealthFixes(ctx.cwd, { limit: parsed.limit, dryRun: parsed.dryRun });
        await openMarkdown(ctx, "kb health fix", getHealthFixText(report));
        return;
      }

      const report = await healthCheckKnowledgeBase(ctx.cwd, parsed.limit);
      await openMarkdown(ctx, "kb health", getHealthCheckText(report));
    },
  });

  pi.registerCommand("kb-search-handoff", {
    description: "Write a durable BM25 search handoff artifact into the KB output tree",
    handler: async (args: string, ctx: ExtensionCommandContext) => {
      const { query, scope, limit } = parseSearchCommandArgs(args);
      if (!query) {
        ctx.ui.notify("Usage: /kb-search-handoff [--scope all|artifacts|sources] [--limit N] <query>", "warning");
        return;
      }

      const result = await createSearchHandoff(ctx.cwd, { query, scope, limit });
      await refreshUi(ctx);
      await openMarkdown(ctx, "kb search handoff", getSearchHandoffText(result));
    },
  });

  pi.registerTool({
    name: "kb_get_status",
    label: "kb_get_status",
    description: "Get the configured knowledge-base paths, tracked counts, and recent tracked sources or artifacts.",
    promptSnippet: "Get knowledge-base configuration, paths, counts, and recent tracked items.",
    promptGuidelines: [
      "Use kb_get_status before a larger knowledge-base task when you need the current root paths or tracked counts.",
      "Do not call kb_get_status repeatedly if nothing changed; rely on the returned paths and counts until you mutate the KB.",
      "This is the agent-facing primitive; users should use /kb-status instead of invoking low-level tool flows.",
    ],
    parameters: KbGetStatusParamsSchema,
    async execute(
      _toolCallId: string,
      _params: KbGetStatusParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const status = await getKnowledgeBaseStatus(ctx.cwd);
      await refreshUi(ctx);
      return {
        content: [{ type: "text", text: getStatusText(status) }],
        details: { status },
      };
    },
  });

  pi.registerTool({
    name: "kb_search",
    label: "kb_search",
    description: "Run BM25 search across the local knowledge base, including tracked sources and markdown artifacts.",
    promptSnippet: "Search the local knowledge base with BM25 ranking.",
    promptGuidelines: [
      "Use kb_search when you need retrieval over the local wiki, outputs, schema, or tracked source metadata.",
      "Prefer kb_search over manually scanning many files when the task starts with a topical query.",
      "This is the agent-facing primitive; users should use /kb-search for direct interactive lookup.",
    ],
    parameters: KbSearchParamsSchema,
    async execute(
      _toolCallId: string,
      params: KbSearchParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const scope = params.scope ?? "all";
      const hits = await searchKnowledgeBase(ctx.cwd, params.query, scope, params.limit);
      return {
        content: [{ type: "text", text: getSearchText(params.query, scope, hits) }],
        details: { query: params.query, scope, hits },
      };
    },
  });

  pi.registerTool({
    name: "kb_health_check",
    label: "kb_health_check",
    description: "Run BM25-backed health checks to find weak notes, missing links, and untracked KB files.",
    promptSnippet: "Run BM25-backed health checks over the local knowledge base.",
    promptGuidelines: [
      "Use kb_health_check when you want cleanup suggestions, structural linting, or likely missing cross-links in the KB.",
      "Review the reported issues before making bulk changes, because BM25-based link suggestions are heuristic.",
      "This is the agent-facing primitive; users should use /kb-health for direct interactive inspection.",
    ],
    parameters: KbHealthCheckParamsSchema,
    async execute(
      _toolCallId: string,
      params: KbHealthCheckParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const report = await healthCheckKnowledgeBase(ctx.cwd, params.limit);
      return {
        content: [{ type: "text", text: getHealthCheckText(report) }],
        details: { report },
      };
    },
  });

  pi.registerTool({
    name: "kb_apply_health_fixes",
    label: "kb_apply_health_fixes",
    description: "Apply conservative automatic fixes for BM25-backed health issues, including missing source IDs and related-note links.",
    promptSnippet: "Apply conservative automatic fixes for KB health-check issues.",
    promptGuidelines: [
      "Use kb_apply_health_fixes when the user wants the knowledge base cleaned up automatically instead of only receiving lint output.",
      "Do not call kb_apply_health_fixes unless the user explicitly asked for repair/autofix or clearly approved cleanup.",
      "Use dryRun=true first when you want to preview changes before mutating notes or metadata.",
    ],
    parameters: KbApplyHealthFixesParamsSchema,
    async execute(
      _toolCallId: string,
      params: KbApplyHealthFixesParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const report = await applyHealthFixes(ctx.cwd, { limit: params.limit, dryRun: params.dryRun });
      await refreshUi(ctx);
      return {
        content: [{ type: "text", text: getHealthFixText(report) }],
        details: { report },
      };
    },
  });

  pi.registerTool({
    name: "kb_search_handoff",
    label: "kb_search_handoff",
    description: "Create a durable markdown dossier from top BM25 search hits so larger KB queries can build on a saved artifact.",
    promptSnippet: "Create a durable search handoff artifact from BM25 search hits.",
    promptGuidelines: [
      "Use kb_search_handoff when a retrieval step should become a durable artifact for downstream synthesis work.",
      "Prefer kb_search_handoff over pasted ad hoc search results when the search itself should become part of the knowledge base.",
      "This is the agent-facing primitive; users should use /kb-search-handoff when they want to trigger it themselves.",
    ],
    parameters: KbSearchHandoffParamsSchema,
    async execute(
      _toolCallId: string,
      params: KbSearchHandoffParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const result = await createSearchHandoff(ctx.cwd, params);
      await refreshUi(ctx);
      return {
        content: [{ type: "text", text: getSearchHandoffText(result) }],
        details: result,
      };
    },
  });

  pi.registerTool({
    name: "kb_register_source",
    label: "kb_register_source",
    description: "Register or update a manually ingested source in the knowledge-base index.",
    promptSnippet: "Register a source that already exists externally or in raw/ so it becomes part of the tracked knowledge base.",
    promptGuidelines: [
      "Use kb_register_source after you ingest or decide to track a paper, article, repo, dataset, image set, or local file.",
      "This tool tracks metadata only; it does not download or convert the source for you.",
      "Provide rawPath when the source has been saved under knowledge-base/raw/ so future work can find it quickly.",
      "Treat this as an agent-only mutation primitive rather than a user-facing interface.",
    ],
    parameters: KbRegisterSourceParamsSchema,
    async execute(
      _toolCallId: string,
      params: KbRegisterSourceParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const result = await registerSource(ctx.cwd, params);
      await refreshUi(ctx);
      return {
        content: [{
          type: "text",
          text: result.created
            ? `Registered ${result.source.id}: ${result.source.title}`
            : `Updated ${result.source.id}: ${result.source.title}`,
        }],
        details: result,
      };
    },
  });

  pi.registerTool({
    name: "kb_write_artifact",
    label: "kb_write_artifact",
    description: "Write a markdown artifact into knowledge-base/wiki or knowledge-base/output and update the knowledge-base index.",
    promptSnippet: "Write durable markdown notes, summaries, reports, or other artifacts into the tracked knowledge base.",
    promptGuidelines: [
      "Use kb_write_artifact when the result should persist in the knowledge base instead of staying only in chat.",
      "Keep paths relative to the selected location directory and do not include .. segments.",
      "Use location=wiki for evergreen notes and concept pages, and location=output for deliverables or presentation-ready artifacts.",
      "Treat this as an agent-only mutation primitive rather than a user-facing interface.",
    ],
    parameters: KbWriteArtifactParamsSchema,
    async execute(
      _toolCallId: string,
      params: KbWriteArtifactParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const result = await writeArtifact(ctx.cwd, params);
      await refreshUi(ctx);
      return {
        content: [{
          type: "text",
          text: `${result.created ? "Wrote" : "Updated"} ${result.relativePath}`,
        }],
        details: result,
      };
    },
  });

  pi.registerTool({
    name: "kb_update_schema",
    label: "kb_update_schema",
    description: "Rewrite the knowledge-base AGENTS.md schema file when the directory contract or filing conventions evolve.",
    promptSnippet: "Update the KB AGENTS.md schema file that documents the knowledge-base structure and working conventions.",
    promptGuidelines: [
      "Use kb_update_schema when the knowledge-base structure or workflow conventions change and the schema document should be refreshed.",
      "Write the full AGENTS.md contents, not a fragment, so the schema file stays self-contained.",
      "Treat this as an agent-only mutation primitive rather than a user-facing interface.",
    ],
    parameters: KbUpdateSchemaParamsSchema,
    async execute(
      _toolCallId: string,
      params: KbUpdateSchemaParams,
      _signal: AbortSignal | undefined,
      _onUpdate: unknown,
      ctx: ExtensionContext,
    ) {
      const result = await writeSchemaDocument(ctx.cwd, params.content);
      await refreshUi(ctx);
      return {
        content: [{ type: "text", text: `Updated ${result.path}` }],
        details: result,
      };
    },
  });
}

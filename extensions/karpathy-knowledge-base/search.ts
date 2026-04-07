import { readdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, relative, resolve } from "node:path";
import { withFileMutationQueue } from "@mariozechner/pi-coding-agent";
import {
  HealthCheckReportSchema,
  HealthFixReportSchema,
  PathPolicy,
  SearchHandoffResultSchema,
  SearchHitSchema,
} from "./models.js";
import { getKnowledgeBasePaths, loadConfig, loadIndex, saveIndex, writeArtifact } from "./storage.js";
import type {
  ArtifactLocation,
  ArtifactRecord,
  HealthFixAction,
  HealthFixReport,
  HealthCheckIssue,
  HealthCheckReport,
  SearchHit,
  SearchHandoffResult,
  SearchScope,
} from "./types.js";

const BM25_K1 = 1.2;
const BM25_B = 0.75;
const DEFAULT_SEARCH_LIMIT = 8;
const DEFAULT_HEALTH_LIMIT = 20;
const MIN_RELATED_SCORE = 1.0;
const MIN_SOURCE_SCORE = 0.8;
const SPARSE_ARTIFACT_TOKENS = 40;
const TEXT_EXCERPT_BYTES = 4000;
const RAW_TEXT_EXTENSIONS = new Set([".md", ".txt", ".csv", ".json", ".py", ".yaml", ".yml"]);
const WORD_REGEX = /[\p{L}\p{N}_-]+/gu;
const HAN_REGEX = /\p{Script=Han}/u;

type CorpusDoc = {
  key: string;
  kind: "artifact" | "source" | "schema";
  title: string;
  text: string;
  path?: string;
  absolutePath?: string;
  reference?: string;
  location?: ArtifactLocation;
  tracked: boolean;
  sourceIds: string[];
  outboundLinks: Set<string>;
  tokens: string[];
};

type RelatedSuggestion = {
  doc: CorpusDoc;
  candidate: CorpusDoc;
  score: number;
};

type CorpusBundle = {
  docs: CorpusDoc[];
  artifactDocs: CorpusDoc[];
  sourceDocs: CorpusDoc[];
  rawFiles: string[];
};

type Bm25Index = {
  docs: CorpusDoc[];
  docFreq: Map<string, number>;
  averageLength: number;
};

function normalizeComparablePath(input: string): string {
  return input.replace(/\\/g, "/");
}

function deriveTitleFromPath(path: string): string {
  return basename(path, extname(path)).replace(/[-_]+/g, " ").trim() || basename(path);
}

function tokenize(text: string): string[] {
  const lower = text.toLowerCase();
  const tokens: string[] = [];

  for (const match of lower.matchAll(WORD_REGEX)) {
    const token = match[0];
    if (!token) continue;

    if (HAN_REGEX.test(token)) {
      const chars = [...token];
      if (chars.length === 1) {
        tokens.push(chars[0]);
        continue;
      }
      for (let i = 0; i < chars.length - 1; i += 1) {
        tokens.push(`${chars[i]}${chars[i + 1]}`);
      }
      continue;
    }

    tokens.push(token);
  }

  return tokens;
}

function slugify(input: string): string {
  const slug = input
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return slug || "query";
}

function formatTimestampForPath(date = new Date()): string {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function normalizeLinkPath(input: string): string {
  return input.replace(/\\/g, "/");
}

function buildRelatedLink(currentAbsolutePath: string, targetAbsolutePath: string): string {
  const relativePath = normalizeLinkPath(relative(dirname(currentAbsolutePath), targetAbsolutePath));
  return relativePath.startsWith(".") ? relativePath : `./${relativePath}`;
}

function appendRelatedLinkMarkdown(content: string, linkPath: string, title: string): string {
  if (content.includes(`](${linkPath})`)) return content;

  const trimmed = content.trimEnd();
  const relatedSectionRegex = /^## Related\s*$/m;
  if (relatedSectionRegex.test(trimmed)) {
    return `${trimmed}\n- [${title}](${linkPath})\n`;
  }

  return `${trimmed}\n\n## Related\n\n- [${title}](${linkPath})\n`;
}

function buildBm25Index(docs: CorpusDoc[]): Bm25Index {
  const docFreq = new Map<string, number>();
  let totalLength = 0;

  for (const doc of docs) {
    totalLength += doc.tokens.length;
    for (const token of new Set(doc.tokens)) {
      docFreq.set(token, (docFreq.get(token) ?? 0) + 1);
    }
  }

  return {
    docs,
    docFreq,
    averageLength: docs.length > 0 ? totalLength / docs.length : 0,
  };
}

function scoreDocument(queryTokens: string[], index: Bm25Index, doc: CorpusDoc): number {
  if (queryTokens.length === 0 || doc.tokens.length === 0 || index.docs.length === 0) return 0;

  const termFreq = new Map<string, number>();
  for (const token of doc.tokens) {
    termFreq.set(token, (termFreq.get(token) ?? 0) + 1);
  }

  const docLength = doc.tokens.length;
  let score = 0;

  for (const token of new Set(queryTokens)) {
    const freq = termFreq.get(token) ?? 0;
    if (freq === 0) continue;

    const df = index.docFreq.get(token) ?? 0;
    const idf = Math.log(1 + (index.docs.length - df + 0.5) / (df + 0.5));
    const denominator = freq + BM25_K1 * (1 - BM25_B + BM25_B * (docLength / Math.max(index.averageLength, 1)));
    score += idf * (freq * (BM25_K1 + 1)) / denominator;
  }

  return score;
}

function makeSnippet(text: string, query: string, tokens: string[]): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (!compact) return "";

  const lower = compact.toLowerCase();
  const directQuery = query.trim().toLowerCase();
  let index = directQuery ? lower.indexOf(directQuery) : -1;

  if (index < 0) {
    for (const token of tokens) {
      index = lower.indexOf(token);
      if (index >= 0) break;
    }
  }

  if (index < 0) {
    return compact.slice(0, 180);
  }

  const start = Math.max(0, index - 80);
  const end = Math.min(compact.length, index + 120);
  const prefix = start > 0 ? "..." : "";
  const suffix = end < compact.length ? "..." : "";
  return `${prefix}${compact.slice(start, end)}${suffix}`;
}

async function listFilesRecursively(root: string, predicate: (path: string) => boolean): Promise<string[]> {
  try {
    const entries = await readdir(root, { withFileTypes: true });
    const results: string[] = [];

    for (const entry of entries) {
      const absolute = resolve(root, entry.name);
      if (entry.isDirectory()) {
        results.push(...await listFilesRecursively(absolute, predicate));
        continue;
      }
      if (entry.isFile() && predicate(absolute)) {
        results.push(absolute);
      }
    }

    return results;
  } catch {
    return [];
  }
}

function parseLocalMarkdownLinks(filePath: string, text: string, cwd: string): Set<string> {
  const links = new Set<string>();
  const regex = /\[[^\]]*\]\(([^)]+)\)/g;

  for (const match of text.matchAll(regex)) {
    const rawTarget = match[1]?.trim();
    if (!rawTarget) continue;
    const cleanTarget = rawTarget.replace(/^<|>$/g, "").split("#")[0].trim();
    if (!cleanTarget) continue;
    if (/^(https?:|mailto:|data:)/i.test(cleanTarget)) continue;

    const resolved = resolve(dirname(filePath), cleanTarget);
    links.add(normalizeComparablePath(relative(cwd, resolved)));
  }

  return links;
}

async function readTextExcerpt(path: string): Promise<string> {
  try {
    const extension = extname(path).toLowerCase();
    if (!RAW_TEXT_EXTENSIONS.has(extension)) return "";
    const content = await readFile(path, "utf8");
    return content.slice(0, TEXT_EXCERPT_BYTES);
  } catch {
    return "";
  }
}

async function buildCorpus(cwd: string): Promise<CorpusBundle> {
  const config = await loadConfig(cwd);
  if (!config) {
    throw new Error("Knowledge base is not initialized yet. Run /kb-init first.");
  }

  const index = await loadIndex(cwd);
  const paths = getKnowledgeBasePaths(cwd, config);
  const artifactByKey = new Map<string, ArtifactRecord>();
  for (const artifact of index.artifacts) {
    artifactByKey.set(`${artifact.location}:${artifact.path}`, artifact);
  }

  const artifactDocs: CorpusDoc[] = [];
  const sourceDocs: CorpusDoc[] = [];
  const schemaDocs: CorpusDoc[] = [];

  const wikiFiles = await listFilesRecursively(paths.wikiAbsolute, (path) => extname(path).toLowerCase() === ".md");
  const outputFiles = await listFilesRecursively(paths.outputAbsolute, (path) => extname(path).toLowerCase() === ".md");
  const rawFilesAbsolute = await listFilesRecursively(paths.rawAbsolute, () => true);
  const rawFiles = rawFilesAbsolute.map((path) => normalizeComparablePath(relative(cwd, path)));

  for (const absolutePath of wikiFiles) {
    const text = await readTextExcerpt(absolutePath);
    const path = normalizeComparablePath(relative(paths.wikiAbsolute, absolutePath));
    const tracked = artifactByKey.get(`wiki:${path}`);
    artifactDocs.push({
      key: `artifact:wiki:${path}`,
      kind: "artifact",
      title: tracked?.title ?? deriveTitleFromPath(path),
      text,
      path: `${config.wikiDir}/${path}`,
      absolutePath,
      location: "wiki",
      tracked: !!tracked,
      sourceIds: tracked?.sourceIds ?? [],
      outboundLinks: parseLocalMarkdownLinks(absolutePath, text, cwd),
      tokens: tokenize(`${tracked?.title ?? deriveTitleFromPath(path)}\n${text}`),
    });
  }

  for (const absolutePath of outputFiles) {
    const text = await readTextExcerpt(absolutePath);
    const path = normalizeComparablePath(relative(paths.outputAbsolute, absolutePath));
    const tracked = artifactByKey.get(`output:${path}`);
    artifactDocs.push({
      key: `artifact:output:${path}`,
      kind: "artifact",
      title: tracked?.title ?? deriveTitleFromPath(path),
      text,
      path: `${config.outputDir}/${path}`,
      absolutePath,
      location: "output",
      tracked: !!tracked,
      sourceIds: tracked?.sourceIds ?? [],
      outboundLinks: parseLocalMarkdownLinks(absolutePath, text, cwd),
      tokens: tokenize(`${tracked?.title ?? deriveTitleFromPath(path)}\n${text}`),
    });
  }

  const schemaText = await readTextExcerpt(paths.schemaAbsolute);
  if (schemaText) {
    schemaDocs.push({
      key: "schema:agents",
      kind: "schema",
      title: "Knowledge Base Schema",
      text: schemaText,
      path: paths.schemaPath,
      absolutePath: paths.schemaAbsolute,
      tracked: true,
      sourceIds: [],
      outboundLinks: new Set<string>(),
      tokens: tokenize(`Knowledge Base Schema\n${schemaText}`),
    });
  }

  for (const source of index.sources) {
    const rawExcerpt = source.rawPath ? await readTextExcerpt(resolve(cwd, source.rawPath)) : "";
    const body = [source.title, source.summary ?? "", source.tags.join(" "), source.reference, rawExcerpt].join("\n");
    sourceDocs.push({
      key: `source:${source.id}`,
      kind: "source",
      title: source.title,
      text: body,
      path: source.rawPath,
      reference: source.reference,
      tracked: true,
      sourceIds: [source.id],
      outboundLinks: new Set<string>(),
      tokens: tokenize(body),
    });
  }

  return {
    docs: [...artifactDocs, ...sourceDocs, ...schemaDocs],
    artifactDocs,
    sourceDocs,
    rawFiles,
  };
}

function formatHit(doc: CorpusDoc, score: number, query: string, queryTokens: string[]): SearchHit {
  return {
    kind: doc.kind,
    title: doc.title,
    score,
    snippet: makeSnippet(doc.text, query, queryTokens),
    ...(doc.path ? { path: doc.path } : {}),
    ...(doc.reference ? { reference: doc.reference } : {}),
    ...(doc.location ? { location: doc.location } : {}),
    tracked: doc.tracked,
    sourceIds: doc.sourceIds,
  };
}

export async function searchKnowledgeBase(
  cwd: string,
  query: string,
  scope: SearchScope = "all",
  limit = DEFAULT_SEARCH_LIMIT,
): Promise<SearchHit[]> {
  return new KnowledgeBaseSearchService(cwd).search(query, scope, limit);
}

function findBestRelatedSuggestion(
  bundle: CorpusBundle,
  index: Bm25Index,
  doc: CorpusDoc,
  minimumScore = MIN_RELATED_SCORE,
): RelatedSuggestion | null {
  const queryTokens = tokenize(`${doc.title}\n${doc.text.slice(0, 1200)}`);
  const candidates = bundle.artifactDocs
    .filter((candidate) => candidate.key !== doc.key)
    .map((candidate) => ({ candidate, score: scoreDocument(queryTokens, index, candidate) }))
    .filter((item) => item.score >= minimumScore)
    .sort((a, b) => b.score - a.score);

  const suggestion = candidates.find((item) => item.candidate.path && !doc.outboundLinks.has(item.candidate.path ?? ""));
  return suggestion ? { doc, candidate: suggestion.candidate, score: suggestion.score } : null;
}

function buildSearchHandoffMarkdown(query: string, scope: SearchScope, hits: SearchHit[]): string {
  const topPaths = hits
    .map((hit) => hit.path)
    .filter((path): path is string => typeof path === "string" && path.length > 0)
    .slice(0, 6);

  const sections = [
    "# Search Handoff",
    "",
    `- query: ${query}`,
    `- scope: ${scope}`,
    `- generated: ${new Date().toISOString()}`,
    `- results: ${hits.length}`,
    "",
    "## Why this exists",
    "",
    "This dossier captures the top BM25 matches for a larger downstream agent query so the work can be resumed from a durable markdown artifact instead of a transient chat-only search step.",
    "",
    "## Top hits",
    "",
  ];

  for (const [index, hit] of hits.entries()) {
    sections.push(`### ${index + 1}. ${hit.title}`);
    sections.push("");
    sections.push(`- kind: ${hit.kind}`);
    sections.push(`- score: ${hit.score.toFixed(2)}`);
    if (hit.location) sections.push(`- location: ${hit.location}`);
    if (hit.path) sections.push(`- path: ${hit.path}`);
    if (hit.reference) sections.push(`- reference: ${hit.reference}`);
    if (hit.sourceIds.length > 0) sections.push(`- sourceIds: ${hit.sourceIds.join(", ")}`);
    if (hit.snippet) {
      sections.push("");
      sections.push(hit.snippet);
    }
    sections.push("");
  }

  sections.push("## Suggested next read set");
  sections.push("");
  sections.push(...(topPaths.length > 0 ? topPaths.map((path) => `- ${path}`) : ["- no file-backed hits available"]));
  sections.push("");
  sections.push("## Suggested follow-up prompt");
  sections.push("");
  sections.push("```text");
  sections.push(buildSearchHandoffPrompt(query, topPaths));
  sections.push("```");

  return sections.join("\n");
}

function buildSearchHandoffPrompt(query: string, paths: string[]): string {
  if (paths.length === 0) {
    return `Use the search handoff for \"${query}\" as the starting point, inspect the listed hits, and produce a durable markdown synthesis.`;
  }

  return [
    `Use the search handoff for \"${query}\" as the starting point.`,
    "Read these files first:",
    ...paths.map((path) => `- ${path}`),
    "Then synthesize the answer into a durable markdown artifact instead of replying only in chat.",
  ].join("\n");
}

class Bm25SearchEngine {
  private readonly index: Bm25Index;

  constructor(private readonly docs: CorpusDoc[]) {
    this.index = buildBm25Index(docs);
  }

  search(query: string, limit: number): Array<{ doc: CorpusDoc; score: number }> {
    const queryTokens = tokenize(query);
    if (queryTokens.length === 0) return [];

    return this.docs
      .map((doc) => ({ doc, score: scoreDocument(queryTokens, this.index, doc) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }

  bestRelated(doc: CorpusDoc, minimumScore = MIN_RELATED_SCORE): RelatedSuggestion | null {
    return findBestRelatedSuggestion({
      docs: this.docs,
      artifactDocs: this.docs.filter((candidate) => candidate.kind === "artifact"),
      sourceDocs: [],
      rawFiles: [],
    }, this.index, doc, minimumScore);
  }

  scoreAgainst(query: string, docs: CorpusDoc[], minimumScore: number): Array<{ sourceDoc: CorpusDoc; score: number }> {
    const queryTokens = tokenize(query);
    return docs
      .map((sourceDoc) => ({ sourceDoc, score: scoreDocument(queryTokens, this.index, sourceDoc) }))
      .filter((item) => item.score >= minimumScore)
      .sort((a, b) => b.score - a.score);
  }
}

class KnowledgeBaseSearchService {
  constructor(private readonly cwd: string) {}

  private async buildCorpus(): Promise<CorpusBundle> {
    return buildCorpus(this.cwd);
  }

  async search(query: string, scope: SearchScope = "all", limit = DEFAULT_SEARCH_LIMIT): Promise<SearchHit[]> {
    const bundle = await this.buildCorpus();
    const docs = bundle.docs.filter((doc) => {
      if (scope === "all") return true;
      if (scope === "sources") return doc.kind === "source";
      return doc.kind !== "source";
    });

    const engine = new Bm25SearchEngine(docs);
    const hits = engine.search(query, limit).map((item) =>
      formatHit(item.doc, item.score, query, tokenize(query)),
    );
    return SearchHitSchema.array().parse(hits);
  }

  async healthCheck(limit = DEFAULT_HEALTH_LIMIT): Promise<HealthCheckReport> {
    const config = await loadConfig(this.cwd);
    if (!config) {
      throw new Error("Knowledge base is not initialized yet. Run /kb-init first.");
    }

    const index = await loadIndex(this.cwd);
    const bundle = await this.buildCorpus();
    const issues: HealthCheckIssue[] = [];
    const artifactEngine = new Bm25SearchEngine(bundle.artifactDocs);
    const referencedSources = new Set(index.artifacts.flatMap((artifact) => artifact.sourceIds));
    const trackedArtifactPaths = new Set(index.artifacts.map((artifact) => `${artifact.location === "wiki" ? config.wikiDir : config.outputDir}/${artifact.path}`));
    const trackedRawPaths = new Set(index.sources.flatMap((source) => source.rawPath ? [normalizeComparablePath(source.rawPath)] : []));

    for (const doc of bundle.artifactDocs) {
      if (!doc.tracked) {
        issues.push({
          kind: "artifact_untracked",
          severity: "warning",
          title: doc.title,
          message: "This markdown file exists in the knowledge base but is not tracked in the KB index.",
          path: doc.path,
        });
      }

      if (doc.tracked && doc.sourceIds.length === 0) {
        issues.push({
          kind: "artifact_missing_source",
          severity: "warning",
          title: doc.title,
          message: "This tracked artifact has no source IDs attached.",
          path: doc.path,
        });
      }

      if (doc.tokens.length < SPARSE_ARTIFACT_TOKENS) {
        issues.push({
          kind: "artifact_sparse",
          severity: "info",
          title: doc.title,
          message: `This note looks sparse (${doc.tokens.length} indexed tokens). Consider expanding or merging it.`,
          path: doc.path,
        });
      }

      const outboundMdLinks = [...doc.outboundLinks].filter((target) => target.endsWith(".md"));
      if (outboundMdLinks.length === 0) {
        issues.push({
          kind: "artifact_missing_links",
          severity: "info",
          title: doc.title,
          message: "This artifact has no outbound markdown links.",
          path: doc.path,
        });
      }

      const suggestion = artifactEngine.bestRelated(doc);
      if (suggestion?.candidate.path && doc.path) {
        issues.push({
          kind: "artifact_possible_link",
          severity: "info",
          title: doc.title,
          message: `BM25 suggests this note may relate to ${suggestion.candidate.path}.`,
          path: doc.path,
          relatedPath: suggestion.candidate.path,
          score: suggestion.score,
        });
      }
    }

    for (const source of index.sources) {
      if (!referencedSources.has(source.id)) {
        issues.push({
          kind: "source_unreferenced",
          severity: "info",
          title: source.title,
          message: "This source is registered but not referenced by any tracked artifact.",
          ...(source.rawPath ? { path: source.rawPath } : {}),
        });
      }
    }

    for (const rawFile of bundle.rawFiles) {
      if (!trackedRawPaths.has(rawFile)) {
        issues.push({
          kind: "raw_untracked",
          severity: "warning",
          title: deriveTitleFromPath(rawFile),
          message: "This raw file exists under raw/ but is not attached to any registered source.",
          path: rawFile,
        });
      }
    }

    for (const trackedPath of trackedArtifactPaths) {
      if (!bundle.artifactDocs.some((doc) => doc.path === trackedPath)) {
        issues.push({
          kind: "artifact_untracked",
          severity: "warning",
          title: deriveTitleFromPath(trackedPath),
          message: "This tracked artifact is missing on disk.",
          path: trackedPath,
        });
      }
    }

    const finalIssues = issues
      .sort((a, b) => {
        const severityDelta = severityWeight(b.severity) - severityWeight(a.severity);
        if (severityDelta !== 0) return severityDelta;
        return (b.score ?? 0) - (a.score ?? 0);
      })
      .slice(0, limit);

    return HealthCheckReportSchema.parse({
      generatedAt: new Date().toISOString(),
      totalIssues: issues.length,
      issues: finalIssues,
    });
  }

  async applyFixes(options?: { limit?: number; dryRun?: boolean }): Promise<HealthFixReport> {
    const config = await loadConfig(this.cwd);
    if (!config) {
      throw new Error("Knowledge base is not initialized yet. Run /kb-init first.");
    }

    const dryRun = options?.dryRun === true;
    const limit = options?.limit ?? DEFAULT_HEALTH_LIMIT;
    const bundle = await this.buildCorpus();
    const sourceEngine = new Bm25SearchEngine(bundle.sourceDocs);
    const artifactEngine = new Bm25SearchEngine(bundle.artifactDocs);
    const kbIndex = await loadIndex(this.cwd);
    const actions: HealthFixAction[] = [];

    for (const artifact of kbIndex.artifacts) {
      if (actions.length >= limit) break;
      if (artifact.sourceIds.length > 0) continue;

      const doc = bundle.artifactDocs.find(
        (candidate) => candidate.location === artifact.location && candidate.path === `${artifact.location === "wiki" ? config.wikiDir : config.outputDir}/${artifact.path}`,
      );
      if (!doc) continue;

      const matches = sourceEngine.scoreAgainst(`${doc.title}\n${doc.text}`, bundle.sourceDocs, 0)
        .sort((a, b) => b.score - a.score);
      const best = matches[0];
      const usableBest = bundle.sourceDocs.length === 1
        ? best
        : best && best.score >= MIN_SOURCE_SCORE
          ? best
          : undefined;
      if (!usableBest || usableBest.sourceDoc.sourceIds.length === 0 || !doc.path) continue;

      const sourceId = usableBest.sourceDoc.sourceIds[0];
      actions.push({
        kind: "assign_source",
        title: doc.title,
        path: doc.path,
        details: `Assign ${sourceId} to this tracked artifact based on BM25 similarity to ${usableBest.sourceDoc.title}.`,
        score: usableBest.score,
      });

      if (!dryRun) {
        artifact.sourceIds = [sourceId];
      }
    }

    for (const doc of bundle.artifactDocs) {
      if (actions.length >= limit) break;
      if (!doc.absolutePath || !doc.path) continue;

      const suggestion = artifactEngine.bestRelated(doc, 0.2);
      if (!suggestion?.candidate.absolutePath || !suggestion.candidate.path) continue;

      const linkPath = buildRelatedLink(doc.absolutePath, suggestion.candidate.absolutePath);
      let currentContent = "";
      try {
        currentContent = await readFile(doc.absolutePath, "utf8");
      } catch {
        continue;
      }

      if (currentContent.includes(`](${linkPath})`)) continue;

      actions.push({
        kind: "append_related_link",
        title: doc.title,
        path: doc.path,
        details: `Append a Related link to ${suggestion.candidate.path}.`,
        score: suggestion.score,
      });

      if (!dryRun) {
        const nextContent = appendRelatedLinkMarkdown(currentContent, linkPath, suggestion.candidate.title);
        await withFileMutationQueue(doc.absolutePath, async () => {
          await writeFile(doc.absolutePath!, nextContent.endsWith("\n") ? nextContent : `${nextContent}\n`, "utf8");
        });
      }
    }

    if (!dryRun) {
      await saveIndex(this.cwd, kbIndex);
    }

    return HealthFixReportSchema.parse({
      generatedAt: new Date().toISOString(),
      applied: !dryRun,
      totalActions: actions.length,
      actions,
    });
  }

  async createSearchHandoff(options: { query: string; scope?: SearchScope; limit?: number; path?: string }): Promise<SearchHandoffResult> {
    const scope = options.scope ?? "all";
    const hits = await this.search(options.query, scope, options.limit);
    const path = options.path?.trim() || `search-handoffs/${slugify(options.query)}-${formatTimestampForPath()}`;
    const followUpPrompt = buildSearchHandoffPrompt(
      options.query,
      hits
        .map((hit) => hit.path)
        .filter((value): value is string => typeof value === "string" && value.length > 0)
        .slice(0, 6),
    );

    const artifact = await writeArtifact(this.cwd, {
      location: "output",
      path: PathPolicy.normalizeMarkdownPath(path),
      title: `Search Handoff - ${options.query}`,
      content: buildSearchHandoffMarkdown(options.query, scope, hits),
      sourceIds: [...new Set(hits.flatMap((hit) => hit.sourceIds))],
      artifactType: "search-handoff",
    });

    return SearchHandoffResultSchema.parse({
      query: options.query,
      scope,
      relativePath: artifact.relativePath,
      hits,
      followUpPrompt,
    });
  }
}

function severityWeight(severity: "info" | "warning"): number {
  return severity === "warning" ? 2 : 1;
}

export async function healthCheckKnowledgeBase(cwd: string, limit = DEFAULT_HEALTH_LIMIT): Promise<HealthCheckReport> {
  return new KnowledgeBaseSearchService(cwd).healthCheck(limit);
}

export async function applyHealthFixes(
  cwd: string,
  options?: { limit?: number; dryRun?: boolean },
): Promise<HealthFixReport> {
  return new KnowledgeBaseSearchService(cwd).applyFixes(options);
}

export async function createSearchHandoff(
  cwd: string,
  options: { query: string; scope?: SearchScope; limit?: number; path?: string },
): Promise<SearchHandoffResult> {
  return new KnowledgeBaseSearchService(cwd).createSearchHandoff(options);
}

import { posix, resolve } from "node:path";
import { z } from "zod";

const SOURCE_KIND_VALUES = ["url", "file", "note"] as const;
const ARTIFACT_LOCATION_VALUES = ["wiki", "output"] as const;
const SEARCH_SCOPE_VALUES = ["all", "artifacts", "sources"] as const;
const HEALTH_ISSUE_KIND_VALUES = [
  "artifact_untracked",
  "artifact_missing_source",
  "artifact_sparse",
  "artifact_missing_links",
  "artifact_possible_link",
  "source_unreferenced",
  "raw_untracked",
] as const;
const HEALTH_FIX_KIND_VALUES = ["assign_source", "append_related_link"] as const;
const HEALTH_SEVERITY_VALUES = ["info", "warning"] as const;
const SEARCH_HIT_KIND_VALUES = ["artifact", "source", "schema"] as const;

export const SourceKindSchema = z.enum(SOURCE_KIND_VALUES);
export const ArtifactLocationSchema = z.enum(ARTIFACT_LOCATION_VALUES);
export const SearchScopeSchema = z.enum(SEARCH_SCOPE_VALUES);
export const HealthIssueKindSchema = z.enum(HEALTH_ISSUE_KIND_VALUES);
export const HealthFixKindSchema = z.enum(HEALTH_FIX_KIND_VALUES);
export const HealthSeveritySchema = z.enum(HEALTH_SEVERITY_VALUES);
export const SearchHitKindSchema = z.enum(SEARCH_HIT_KIND_VALUES);

export const SourceRecordSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  kind: SourceKindSchema,
  reference: z.string().min(1),
  rawPath: z.string().min(1).optional(),
  summary: z.string().min(1).optional(),
  tags: z.array(z.string().min(1)),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
}).strict();

export const ArtifactRecordSchema = z.object({
  id: z.string().min(1),
  location: ArtifactLocationSchema,
  path: z.string().min(1),
  title: z.string().min(1),
  artifactType: z.string().min(1).optional(),
  sourceIds: z.array(z.string().min(1)),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
}).strict();

export const KnowledgeBaseConfigSchema = z.object({
  version: z.literal(1),
  rootDir: z.string().min(1),
  rawDir: z.string().min(1),
  wikiDir: z.string().min(1),
  outputDir: z.string().min(1),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
}).strict();

export const KnowledgeBaseIndexSchema = z.object({
  version: z.literal(1),
  nextSourceId: z.number().int().positive(),
  nextArtifactId: z.number().int().positive(),
  sources: z.array(SourceRecordSchema),
  artifacts: z.array(ArtifactRecordSchema),
  updatedAt: z.string().min(1),
}).strict();

export const KnowledgeBasePathsSchema = z.object({
  extensionRoot: z.string().min(1),
  configPath: z.string().min(1),
  indexPath: z.string().min(1),
  schemaPath: z.string().min(1),
  rootDir: z.string().min(1),
  rawDir: z.string().min(1),
  wikiDir: z.string().min(1),
  outputDir: z.string().min(1),
  rootAbsolute: z.string().min(1),
  rawAbsolute: z.string().min(1),
  wikiAbsolute: z.string().min(1),
  outputAbsolute: z.string().min(1),
  schemaAbsolute: z.string().min(1),
}).strict();

export const KnowledgeBaseStatusSchema = z.object({
  configured: z.boolean(),
  config: KnowledgeBaseConfigSchema.nullable(),
  index: KnowledgeBaseIndexSchema,
  paths: KnowledgeBasePathsSchema.nullable(),
  counts: z.object({
    sources: z.number().int().nonnegative(),
    artifacts: z.number().int().nonnegative(),
  }).strict(),
  recentSources: z.array(SourceRecordSchema),
  recentArtifacts: z.array(ArtifactRecordSchema),
}).strict();

export const SearchHitSchema = z.object({
  kind: SearchHitKindSchema,
  title: z.string().min(1),
  score: z.number().finite(),
  snippet: z.string(),
  path: z.string().min(1).optional(),
  reference: z.string().min(1).optional(),
  location: ArtifactLocationSchema.optional(),
  tracked: z.boolean(),
  sourceIds: z.array(z.string().min(1)),
}).strict();

export const HealthCheckIssueSchema = z.object({
  kind: HealthIssueKindSchema,
  severity: HealthSeveritySchema,
  title: z.string().min(1),
  message: z.string().min(1),
  path: z.string().min(1).optional(),
  relatedPath: z.string().min(1).optional(),
  score: z.number().finite().optional(),
}).strict();

export const HealthCheckReportSchema = z.object({
  generatedAt: z.string().min(1),
  totalIssues: z.number().int().nonnegative(),
  issues: z.array(HealthCheckIssueSchema),
}).strict();

export const HealthFixActionSchema = z.object({
  kind: HealthFixKindSchema,
  title: z.string().min(1),
  path: z.string().min(1),
  details: z.string().min(1),
  score: z.number().finite().optional(),
}).strict();

export const HealthFixReportSchema = z.object({
  generatedAt: z.string().min(1),
  applied: z.boolean(),
  totalActions: z.number().int().nonnegative(),
  actions: z.array(HealthFixActionSchema),
}).strict();

export const SearchHandoffResultSchema = z.object({
  query: z.string().min(1),
  scope: SearchScopeSchema,
  relativePath: z.string().min(1),
  hits: z.array(SearchHitSchema),
  followUpPrompt: z.string().min(1),
}).strict();

export class PathPolicy {
  static normalizeRelativePath(input: string): string {
    const trimmed = input.trim().replace(/\\/g, "/");
    if (!trimmed) return "knowledge-base";

    const normalized = posix.normalize(trimmed).replace(/^\.\//, "").replace(/\/$/, "");
    if (!normalized || normalized === ".") return "knowledge-base";
    if (normalized.startsWith("../") || normalized.includes("/../") || normalized.startsWith("/")) {
      throw new Error(`Path must stay inside the project: ${input}`);
    }

    return normalized;
  }

  static normalizeOptionalPath(input: string | undefined): string | undefined {
    const trimmed = input?.trim();
    return trimmed ? PathPolicy.normalizeRelativePath(trimmed) : undefined;
  }

  static normalizeMarkdownPath(input: string): string {
    const normalized = PathPolicy.normalizeRelativePath(input);
    return normalized.endsWith(".md") ? normalized : `${normalized}.md`;
  }

  static normalizeTags(tags: string[] | undefined): string[] {
    const seen = new Set<string>();
    const normalized: string[] = [];

    for (const tag of tags ?? []) {
      const trimmed = tag.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      normalized.push(trimmed);
    }

    return normalized;
  }
}

export class KnowledgeBaseFactory {
  static nowIso(): string {
    return new Date().toISOString();
  }

  static createConfig(rootDir = "knowledge-base", createdAt = KnowledgeBaseFactory.nowIso()) {
    const normalizedRoot = PathPolicy.normalizeRelativePath(rootDir);
    return KnowledgeBaseConfigSchema.parse({
      version: 1,
      rootDir: normalizedRoot,
      rawDir: `${normalizedRoot}/raw`,
      wikiDir: `${normalizedRoot}/wiki`,
      outputDir: `${normalizedRoot}/output`,
      createdAt,
      updatedAt: KnowledgeBaseFactory.nowIso(),
    });
  }

  static createIndex() {
    return KnowledgeBaseIndexSchema.parse({
      version: 1,
      nextSourceId: 1,
      nextArtifactId: 1,
      sources: [],
      artifacts: [],
      updatedAt: KnowledgeBaseFactory.nowIso(),
    });
  }

  static parseConfig(input: unknown) {
    const parsed = KnowledgeBaseConfigSchema.safeParse(input);
    if (parsed.success) return parsed.data;

    if (!input || typeof input !== "object") return null;
    const source = input as Partial<z.infer<typeof KnowledgeBaseConfigSchema>>;
    const createdAt = typeof source.createdAt === "string" && source.createdAt ? source.createdAt : KnowledgeBaseFactory.nowIso();
    const rootDir = typeof source.rootDir === "string" && source.rootDir.trim() ? source.rootDir : "knowledge-base";
    return KnowledgeBaseFactory.createConfig(rootDir, createdAt);
  }

  static parseIndex(input: unknown) {
    const parsed = KnowledgeBaseIndexSchema.safeParse(input);
    if (parsed.success) return parsed.data;

    if (!input || typeof input !== "object") return KnowledgeBaseFactory.createIndex();
    const source = input as Partial<z.infer<typeof KnowledgeBaseIndexSchema>>;
    const sources = z.array(SourceRecordSchema).catch([]).parse(source.sources);
    const artifacts = z.array(ArtifactRecordSchema).catch([]).parse(source.artifacts);

    return KnowledgeBaseIndexSchema.parse({
      version: 1,
      nextSourceId: typeof source.nextSourceId === "number" && source.nextSourceId > 0
        ? source.nextSourceId
        : sources.length + 1,
      nextArtifactId: typeof source.nextArtifactId === "number" && source.nextArtifactId > 0
        ? source.nextArtifactId
        : artifacts.length + 1,
      sources,
      artifacts,
      updatedAt: typeof source.updatedAt === "string" && source.updatedAt ? source.updatedAt : KnowledgeBaseFactory.nowIso(),
    });
  }

  static createPaths(cwd: string, config: z.infer<typeof KnowledgeBaseConfigSchema>, extensionRoot: string, configPath: string, indexPath: string) {
    const rootAbsolute = resolve(cwd, config.rootDir);
    return KnowledgeBasePathsSchema.parse({
      extensionRoot,
      configPath,
      indexPath,
      schemaPath: `${config.rootDir}/AGENTS.md`,
      rootDir: config.rootDir,
      rawDir: config.rawDir,
      wikiDir: config.wikiDir,
      outputDir: config.outputDir,
      rootAbsolute,
      rawAbsolute: resolve(cwd, config.rawDir),
      wikiAbsolute: resolve(cwd, config.wikiDir),
      outputAbsolute: resolve(cwd, config.outputDir),
      schemaAbsolute: resolve(rootAbsolute, "AGENTS.md"),
    });
  }
}

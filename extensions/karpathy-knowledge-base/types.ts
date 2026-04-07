import { StringEnum } from "@mariozechner/pi-ai";
import { Type, type Static } from "@sinclair/typebox";

export const SOURCE_KINDS = ["url", "file", "note"] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const ARTIFACT_LOCATIONS = ["wiki", "output"] as const;
export type ArtifactLocation = (typeof ARTIFACT_LOCATIONS)[number];

export const SEARCH_SCOPES = ["all", "artifacts", "sources"] as const;
export type SearchScope = (typeof SEARCH_SCOPES)[number];

export type KnowledgeBaseConfig = {
  version: 1;
  rootDir: string;
  rawDir: string;
  wikiDir: string;
  outputDir: string;
  createdAt: string;
  updatedAt: string;
};

export type SourceRecord = {
  id: string;
  title: string;
  kind: SourceKind;
  reference: string;
  rawPath?: string;
  summary?: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type ArtifactRecord = {
  id: string;
  location: ArtifactLocation;
  path: string;
  title: string;
  artifactType?: string;
  sourceIds: string[];
  createdAt: string;
  updatedAt: string;
};

export type KnowledgeBaseIndex = {
  version: 1;
  nextSourceId: number;
  nextArtifactId: number;
  sources: SourceRecord[];
  artifacts: ArtifactRecord[];
  updatedAt: string;
};

export type KnowledgeBasePaths = {
  extensionRoot: string;
  configPath: string;
  indexPath: string;
  schemaPath: string;
  rootDir: string;
  rawDir: string;
  wikiDir: string;
  outputDir: string;
  rootAbsolute: string;
  rawAbsolute: string;
  wikiAbsolute: string;
  outputAbsolute: string;
  schemaAbsolute: string;
};

export type KnowledgeBaseStatus = {
  configured: boolean;
  config: KnowledgeBaseConfig | null;
  index: KnowledgeBaseIndex;
  paths: KnowledgeBasePaths | null;
  counts: {
    sources: number;
    artifacts: number;
  };
  recentSources: SourceRecord[];
  recentArtifacts: ArtifactRecord[];
};

export type SearchHit = {
  kind: "artifact" | "source" | "schema";
  title: string;
  score: number;
  snippet: string;
  path?: string;
  reference?: string;
  location?: ArtifactLocation;
  tracked: boolean;
  sourceIds: string[];
};

export type HealthCheckIssue = {
  kind:
    | "artifact_untracked"
    | "artifact_missing_source"
    | "artifact_sparse"
    | "artifact_missing_links"
    | "artifact_possible_link"
    | "source_unreferenced"
    | "raw_untracked";
  severity: "info" | "warning";
  title: string;
  message: string;
  path?: string;
  relatedPath?: string;
  score?: number;
};

export type HealthCheckReport = {
  generatedAt: string;
  totalIssues: number;
  issues: HealthCheckIssue[];
};

export type HealthFixAction = {
  kind: "assign_source" | "append_related_link";
  title: string;
  path: string;
  details: string;
  score?: number;
};

export type HealthFixReport = {
  generatedAt: string;
  applied: boolean;
  totalActions: number;
  actions: HealthFixAction[];
};

export type SearchHandoffResult = {
  query: string;
  scope: SearchScope;
  relativePath: string;
  hits: SearchHit[];
  followUpPrompt: string;
};

export const KbGetStatusParamsSchema = Type.Object({});
export type KbGetStatusParams = Static<typeof KbGetStatusParamsSchema>;

export const KbSearchParamsSchema = Type.Object({
  query: Type.String({ description: "Search query" }),
  scope: Type.Optional(StringEnum(SEARCH_SCOPES)),
  limit: Type.Optional(
    Type.Number({
      description: "Maximum number of results to return",
      minimum: 1,
      maximum: 20,
    }),
  ),
});
export type KbSearchParams = Static<typeof KbSearchParamsSchema>;

export const KbRegisterSourceParamsSchema = Type.Object({
  title: Type.String({ description: "Human-readable title for the source" }),
  kind: StringEnum(SOURCE_KINDS),
  reference: Type.String({ description: "URL, file path, or other external reference for the source" }),
  rawPath: Type.Optional(
    Type.String({ description: "Optional path to the manually ingested raw file inside the knowledge base" }),
  ),
  summary: Type.Optional(Type.String({ description: "Optional short note about why this source matters" })),
  tags: Type.Optional(
    Type.Array(Type.String({ description: "Tag" }), {
      description: "Optional tags for retrieval and grouping",
    }),
  ),
});
export type KbRegisterSourceParams = Static<typeof KbRegisterSourceParamsSchema>;

export const KbWriteArtifactParamsSchema = Type.Object({
  location: StringEnum(ARTIFACT_LOCATIONS),
  path: Type.String({ description: "Path relative to the selected location directory" }),
  title: Type.Optional(Type.String({ description: "Display title for the artifact in the index" })),
  content: Type.String({ description: "Markdown content to write" }),
  sourceIds: Type.Optional(
    Type.Array(Type.String({ description: "Source ID" }), {
      description: "Optional source IDs that informed this artifact",
    }),
  ),
  artifactType: Type.Optional(
    Type.String({ description: "Optional artifact classification such as concept, report, summary, or slides" }),
  ),
});
export type KbWriteArtifactParams = Static<typeof KbWriteArtifactParamsSchema>;

export const KbUpdateSchemaParamsSchema = Type.Object({
  content: Type.String({ description: "Full markdown contents for the knowledge-base AGENTS.md schema file" }),
});
export type KbUpdateSchemaParams = Static<typeof KbUpdateSchemaParamsSchema>;

export const KbHealthCheckParamsSchema = Type.Object({
  limit: Type.Optional(
    Type.Number({
      description: "Maximum number of issues to return",
      minimum: 1,
      maximum: 50,
    }),
  ),
});
export type KbHealthCheckParams = Static<typeof KbHealthCheckParamsSchema>;

export const KbApplyHealthFixesParamsSchema = Type.Object({
  limit: Type.Optional(
    Type.Number({
      description: "Maximum number of fixes to apply",
      minimum: 1,
      maximum: 50,
    }),
  ),
  dryRun: Type.Optional(Type.Boolean({ description: "Preview fixes without mutating files" })),
});
export type KbApplyHealthFixesParams = Static<typeof KbApplyHealthFixesParamsSchema>;

export const KbSearchHandoffParamsSchema = Type.Object({
  query: Type.String({ description: "Search query to build a handoff dossier from" }),
  scope: Type.Optional(StringEnum(SEARCH_SCOPES)),
  limit: Type.Optional(
    Type.Number({
      description: "Maximum number of search hits to include",
      minimum: 1,
      maximum: 20,
    }),
  ),
  path: Type.Optional(
    Type.String({ description: "Optional output path relative to knowledge-base/output/ for the handoff artifact" }),
  ),
});
export type KbSearchHandoffParams = Static<typeof KbSearchHandoffParamsSchema>;

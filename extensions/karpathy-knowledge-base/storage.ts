import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, posix, relative, resolve } from "node:path";
import { withFileMutationQueue } from "@mariozechner/pi-coding-agent";
import { getSchemaText } from "./prompts.js";
import {
  ArtifactRecordSchema,
  HealthCheckReportSchema,
  HealthFixReportSchema,
  KnowledgeBaseFactory,
  KnowledgeBasePathsSchema,
  KnowledgeBaseStatusSchema,
  PathPolicy,
  SearchHandoffResultSchema,
  SearchHitSchema,
  SourceRecordSchema,
} from "./models.js";
import type {
  ArtifactLocation,
  ArtifactRecord,
  KbRegisterSourceParams,
  KbWriteArtifactParams,
  KnowledgeBaseConfig,
  KnowledgeBaseIndex,
  KnowledgeBasePaths,
  KnowledgeBaseStatus,
  SourceRecord,
} from "./types.js";

async function readJsonFile<T>(path: string): Promise<T | null> {
  try {
    const content = await readFile(path, "utf8");
    return JSON.parse(content) as T;
  } catch {
    return null;
  }
}

async function writeJsonFile(path: string, data: unknown): Promise<void> {
  const content = `${JSON.stringify(data, null, 2)}\n`;
  await mkdir(dirname(path), { recursive: true });
  await withFileMutationQueue(path, async () => {
    await writeFile(path, content, "utf8");
  });
}

async function writeTextFile(path: string, content: string): Promise<void> {
  const normalized = content.endsWith("\n") ? content : `${content}\n`;
  await mkdir(dirname(path), { recursive: true });
  await withFileMutationQueue(path, async () => {
    await writeFile(path, normalized, "utf8");
  });
}

function sortByUpdatedAtDesc<T extends { updatedAt: string }>(items: T[]): T[] {
  return [...items].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function ensureInside(basePath: string, targetPath: string): void {
  const rel = relative(basePath, targetPath);
  if (rel.startsWith("..") || rel === "" || posix.isAbsolute(rel.replace(/\\/g, "/"))) {
    throw new Error(`Path escapes the knowledge base root: ${targetPath}`);
  }
}

function getArtifactRelativePath(location: ArtifactLocation, config: KnowledgeBaseConfig, artifactPath: string): string {
  return `${location === "wiki" ? config.wikiDir : config.outputDir}/${artifactPath}`;
}

export function createDefaultConfig(rootDir = "knowledge-base"): KnowledgeBaseConfig {
  return KnowledgeBaseFactory.createConfig(rootDir);
}

export function createDefaultIndex(): KnowledgeBaseIndex {
  return KnowledgeBaseFactory.createIndex();
}

export function getExtensionRoot(cwd: string): string {
  return resolve(cwd, ".pi", "karpathy-kb");
}

export function getConfigPath(cwd: string): string {
  return join(getExtensionRoot(cwd), "config.json");
}

export function getIndexPath(cwd: string): string {
  return join(getExtensionRoot(cwd), "index.json");
}

export function getKnowledgeBasePaths(cwd: string, config: KnowledgeBaseConfig): KnowledgeBasePaths {
  return KnowledgeBaseFactory.createPaths(cwd, config, getExtensionRoot(cwd), getConfigPath(cwd), getIndexPath(cwd));
}

class KnowledgeBaseRepository {
  constructor(private readonly cwd: string) {}

  get paths() {
    return {
      extensionRoot: getExtensionRoot(this.cwd),
      configPath: getConfigPath(this.cwd),
      indexPath: getIndexPath(this.cwd),
    };
  }

  async loadConfig(): Promise<KnowledgeBaseConfig | null> {
    const parsed = await readJsonFile<unknown>(this.paths.configPath);
    return KnowledgeBaseFactory.parseConfig(parsed);
  }

  async saveConfig(config: KnowledgeBaseConfig): Promise<KnowledgeBaseConfig> {
    const normalized = KnowledgeBaseFactory.parseConfig(config) ?? KnowledgeBaseFactory.createConfig();
    const next = {
      ...normalized,
      updatedAt: KnowledgeBaseFactory.nowIso(),
    };
    await writeJsonFile(this.paths.configPath, next);
    return next;
  }

  async loadIndex(): Promise<KnowledgeBaseIndex> {
    const parsed = await readJsonFile<unknown>(this.paths.indexPath);
    return KnowledgeBaseFactory.parseIndex(parsed);
  }

  async saveIndex(index: KnowledgeBaseIndex): Promise<KnowledgeBaseIndex> {
    const normalized = KnowledgeBaseFactory.parseIndex(index);
    const next = {
      ...normalized,
      updatedAt: KnowledgeBaseFactory.nowIso(),
    };
    await writeJsonFile(this.paths.indexPath, next);
    return next;
  }

  async ensureSchemaFile(config: KnowledgeBaseConfig): Promise<void> {
    const paths = this.getKnowledgeBasePaths(config);

    try {
      const content = await readFile(paths.schemaAbsolute, "utf8");
      if (content.trim().length > 0) return;
    } catch {
      // Create the default schema file below.
    }

    await writeTextFile(paths.schemaAbsolute, getSchemaText(paths));
  }

  getKnowledgeBasePaths(config: KnowledgeBaseConfig): KnowledgeBasePaths {
    return KnowledgeBaseFactory.createPaths(
      this.cwd,
      config,
      this.paths.extensionRoot,
      this.paths.configPath,
      this.paths.indexPath,
    );
  }

  async ensureWorkspace(config: KnowledgeBaseConfig): Promise<void> {
    const paths = this.getKnowledgeBasePaths(config);
    await mkdir(paths.extensionRoot, { recursive: true });
    await mkdir(paths.rootAbsolute, { recursive: true });
    await mkdir(paths.rawAbsolute, { recursive: true });
    await mkdir(paths.wikiAbsolute, { recursive: true });
    await mkdir(paths.outputAbsolute, { recursive: true });
    await this.ensureSchemaFile(config);
  }

  async initialize(rootDir?: string): Promise<KnowledgeBaseStatus> {
    const existing = await this.loadConfig();
    const config = rootDir
      ? KnowledgeBaseFactory.createConfig(rootDir, existing?.createdAt ?? KnowledgeBaseFactory.nowIso())
      : existing ?? KnowledgeBaseFactory.createConfig();

    await this.ensureWorkspace(config);
    await this.saveConfig(config);
    const index = await this.loadIndex();
    await this.saveIndex(index);
    return this.getStatus();
  }

  async getStatus(): Promise<KnowledgeBaseStatus> {
    const config = await this.loadConfig();
    const index = await this.loadIndex();
    return KnowledgeBaseStatusSchema.parse({
      configured: !!config,
      config,
      index,
      paths: config ? this.getKnowledgeBasePaths(config) : null,
      counts: {
        sources: index.sources.length,
        artifacts: index.artifacts.length,
      },
      recentSources: sortByUpdatedAtDesc(index.sources).slice(0, 5),
      recentArtifacts: sortByUpdatedAtDesc(index.artifacts).slice(0, 5),
    });
  }

  async registerSource(params: KbRegisterSourceParams): Promise<{
    source: SourceRecord;
    status: KnowledgeBaseStatus;
    created: boolean;
  }> {
    const config = await this.loadConfig();
    if (!config) {
      throw new Error("Knowledge base is not initialized yet. Run /kb-init first.");
    }

    const index = await this.loadIndex();
    const timestamp = KnowledgeBaseFactory.nowIso();
    const reference = params.reference.trim();
    const title = params.title.trim();
    const rawPath = PathPolicy.normalizeOptionalPath(params.rawPath);
    const summary = params.summary?.trim() || undefined;
    const tags = PathPolicy.normalizeTags(params.tags);

    const existing = index.sources.find((source) => source.kind === params.kind && source.reference === reference);
    let source: SourceRecord;
    let created = false;

    if (existing) {
      source = SourceRecordSchema.parse({
        ...existing,
        title: title || existing.title,
        rawPath,
        summary,
        tags,
        updatedAt: timestamp,
      });
      const position = index.sources.findIndex((entry) => entry.id === existing.id);
      index.sources[position] = source;
    } else {
      created = true;
      source = SourceRecordSchema.parse({
        id: `source-${index.nextSourceId}`,
        title,
        kind: params.kind,
        reference,
        ...(rawPath ? { rawPath } : {}),
        ...(summary ? { summary } : {}),
        tags,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      index.nextSourceId += 1;
      index.sources.push(source);
    }

    await this.saveIndex(index);
    return {
      source,
      status: await this.getStatus(),
      created,
    };
  }

  async writeArtifact(params: KbWriteArtifactParams): Promise<{
    artifact: ArtifactRecord;
    status: KnowledgeBaseStatus;
    absolutePath: string;
    relativePath: string;
    created: boolean;
  }> {
    const config = await this.loadConfig();
    if (!config) {
      throw new Error("Knowledge base is not initialized yet. Run /kb-init first.");
    }

    const index = await this.loadIndex();
    const artifactPath = PathPolicy.normalizeMarkdownPath(params.path);
    const baseDir = params.location === "wiki" ? resolve(this.cwd, config.wikiDir) : resolve(this.cwd, config.outputDir);
    const absolutePath = resolve(baseDir, artifactPath);
    ensureInside(baseDir, absolutePath);

    await writeTextFile(absolutePath, params.content);

    const timestamp = KnowledgeBaseFactory.nowIso();
    const title = params.title?.trim() || basename(artifactPath, ".md");
    const sourceIds = PathPolicy.normalizeTags(params.sourceIds);
    const artifactType = params.artifactType?.trim() || undefined;
    const existing = index.artifacts.find((artifact) => artifact.location === params.location && artifact.path === artifactPath);
    let artifact: ArtifactRecord;
    let created = false;

    if (existing) {
      artifact = ArtifactRecordSchema.parse({
        ...existing,
        title,
        artifactType,
        sourceIds,
        updatedAt: timestamp,
      });
      const position = index.artifacts.findIndex((entry) => entry.id === existing.id);
      index.artifacts[position] = artifact;
    } else {
      created = true;
      artifact = ArtifactRecordSchema.parse({
        id: `artifact-${index.nextArtifactId}`,
        location: params.location,
        path: artifactPath,
        title,
        ...(artifactType ? { artifactType } : {}),
        sourceIds,
        createdAt: timestamp,
        updatedAt: timestamp,
      });
      index.nextArtifactId += 1;
      index.artifacts.push(artifact);
    }

    await this.saveIndex(index);
    return {
      artifact,
      status: await this.getStatus(),
      absolutePath,
      relativePath: getArtifactRelativePath(params.location, config, artifactPath),
      created,
    };
  }

  async writeSchemaDocument(content: string): Promise<{
    path: string;
    status: KnowledgeBaseStatus;
  }> {
    const config = await this.loadConfig();
    if (!config) {
      throw new Error("Knowledge base is not initialized yet. Run /kb-init first.");
    }

    const paths = this.getKnowledgeBasePaths(config);
    await writeTextFile(paths.schemaAbsolute, content);
    return {
      path: paths.schemaPath,
      status: await this.getStatus(),
    };
  }
}

export async function loadConfig(cwd: string): Promise<KnowledgeBaseConfig | null> {
  return new KnowledgeBaseRepository(cwd).loadConfig();
}

export async function saveConfig(cwd: string, config: KnowledgeBaseConfig): Promise<KnowledgeBaseConfig> {
  return new KnowledgeBaseRepository(cwd).saveConfig(config);
}

export async function loadIndex(cwd: string): Promise<KnowledgeBaseIndex> {
  return new KnowledgeBaseRepository(cwd).loadIndex();
}

export async function saveIndex(cwd: string, index: KnowledgeBaseIndex): Promise<KnowledgeBaseIndex> {
  return new KnowledgeBaseRepository(cwd).saveIndex(index);
}

export async function ensureWorkspace(cwd: string, config: KnowledgeBaseConfig): Promise<void> {
  await new KnowledgeBaseRepository(cwd).ensureWorkspace(config);
}

export async function initializeKnowledgeBase(cwd: string, rootDir?: string): Promise<KnowledgeBaseStatus> {
  return new KnowledgeBaseRepository(cwd).initialize(rootDir);
}

export async function getKnowledgeBaseStatus(cwd: string): Promise<KnowledgeBaseStatus> {
  return new KnowledgeBaseRepository(cwd).getStatus();
}

export async function registerSource(cwd: string, params: KbRegisterSourceParams): Promise<{
  source: SourceRecord;
  status: KnowledgeBaseStatus;
  created: boolean;
}> {
  return new KnowledgeBaseRepository(cwd).registerSource(params);
}

export async function writeArtifact(cwd: string, params: KbWriteArtifactParams): Promise<{
  artifact: ArtifactRecord;
  status: KnowledgeBaseStatus;
  absolutePath: string;
  relativePath: string;
  created: boolean;
}> {
  return new KnowledgeBaseRepository(cwd).writeArtifact(params);
}

export async function writeSchemaDocument(cwd: string, content: string): Promise<{
  path: string;
  status: KnowledgeBaseStatus;
}> {
  return new KnowledgeBaseRepository(cwd).writeSchemaDocument(content);
}

// Keep these schemas referenced inside this module so the Zod-validated domain layer
// stays connected to the exported public storage API.
void KnowledgeBasePathsSchema;
void SearchHitSchema;
void HealthCheckReportSchema;
void HealthFixReportSchema;
void SearchHandoffResultSchema;

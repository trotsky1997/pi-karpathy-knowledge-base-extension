# pi-karpathy-knowledge-base-extension

[![License: MIT](https://img.shields.io/badge/license-MIT-2F7D32.svg)](LICENSE)
![Version](https://img.shields.io/badge/version-0.1.0-0F4C81.svg)
![Install](https://img.shields.io/badge/pi_install-git%3Agithub.com%2Ftrotsky1997%2Fpi--karpathy--knowledge--base--extension-C26D22.svg)

![pi-karpathy-knowledge-base-extension cover](media/cover.svg)

Karpathy-style personal knowledge-base workflow for Pi.

This package gives Pi a lightweight, Obsidian-friendly knowledge-base scaffold inspired by Andrej Karpathy's workflow:

- collect raw source material
- compile enduring markdown notes into a wiki
- write durable outputs back into the repo
- keep a small source/artifact index so the agent can work against the KB intentionally

The first version is intentionally small and practical:

- scaffolds `knowledge-base/raw/`, `knowledge-base/wiki/`, and `knowledge-base/output/`
- creates `knowledge-base/AGENTS.md` as the schema/contract file for the KB
- stores KB config and the tracked index under `.pi/karpathy-kb/`
- injects KB workflow guidance into agent turns once the KB is initialized
- provides tools to get status, register sources, update the schema file, and write markdown artifacts
- adds BM25 search and BM25-backed health checks for small local knowledge bases
- leaves web fetching, clipping, OCR, image downloading, and other ingest steps to your existing tools

## Layout

After `/kb-init`, the package creates:

- `knowledge-base/raw/`
- `knowledge-base/wiki/`
- `knowledge-base/output/`
- `knowledge-base/AGENTS.md`
- `.pi/karpathy-kb/config.json`
- `.pi/karpathy-kb/index.json`

## User Commands

- `/kb-init [path]` - initialize or refresh the knowledge-base scaffold
- `/kb-status` - show the current KB config, paths, counts, and recent tracked items
- `/kb-help` - show the workflow guide
- `/kb-search <query>` - run BM25 search across the local KB
- `/kb-health [--limit N]` - run BM25-backed health checks
- `/kb-health --fix [--limit N] [--dry-run]` - apply conservative automatic fixes
- `/kb-search-handoff <query>` - save a durable BM25 search dossier into `output/`

These `/kb-*` commands are the human-facing control surface.

## Agent Tools

- `kb_get_status`
- `kb_search`
- `kb_health_check`
- `kb_search_handoff`

These tools are the agent-facing execution surface.

### Suggested workflow

1. Ingest or clip sources with your preferred tools.
2. Save project-relevant raw material into `knowledge-base/raw/` when it belongs in the KB.
3. Ask the agent to track important sources once they matter to ongoing KB work.
4. Keep `knowledge-base/AGENTS.md` current if you change the filing conventions or directory contract.
5. Ask the agent to synthesize evergreen notes into `knowledge-base/wiki/`.
6. Ask the agent to save reports, summaries, slide drafts, and other deliverables into `knowledge-base/output/`.
7. Use `kb_search` or `/kb-search` for quick retrieval, and `kb_health_check` or `/kb-health` for cleanup passes.
8. Use `kb_apply_health_fixes` or `/kb-health --fix` for conservative auto-repairs, and `kb_search_handoff` or `/kb-search-handoff` when a search step should become a durable artifact.

## Install

Local install from this workspace:

```bash
pi install -l /home/aka/pi-playground/pi-karpathy-knowledge-base-extension
```

Install from GitHub:

```bash
pi install -l git:github.com/trotsky1997/pi-karpathy-knowledge-base-extension
```

Quick load without installing:

```bash
pi -e /home/aka/pi-playground/pi-karpathy-knowledge-base-extension/extensions/karpathy-knowledge-base/index.ts
```

## Notes

- This package does not try to replace RAG or ship a heavyweight retrieval stack in v1.
- Search is intentionally a small on-demand BM25 index built from the local files and KB metadata.
- Autofix is intentionally conservative: it only infers missing source IDs and appends related-note links, instead of making broad structural edits.
- `kb_apply_health_fixes` and `/kb-health --fix` are meant for explicit repair requests, not routine autonomous background mutation.
- Raw ingest is intentionally manual or external in this version, matching Karpathy's source-by-source workflow.
- The knowledge-base status widget is lightweight on purpose; the durable state lives in `.pi/karpathy-kb/index.json` and the markdown files under `knowledge-base/`.

## License and citation

- License: `MIT`; see `LICENSE`
- Citation metadata: see `CITATION.cff`

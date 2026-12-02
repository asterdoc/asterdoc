# @asterdoc/docs

The public Asterdoc framework documentation at [docs.asterdoc.com](https://docs.asterdoc.com). It uses Fumadocs, TanStack Start, Tailwind CSS, Vite, and a Cloudflare Worker.

## Development

From this directory:

```bash
bun run dev          # sync generated content, then start on port 3001
bun run build        # sync generated content, then make the Worker build
bun run check        # lint and type-check
bun run test         # run the docs and snippet tests
bun run preview      # serve the production build locally
```

Pages live in `content/docs/`. `ASTERDOC_DOCS_PLATFORM_API=true` includes the
gated Platform API guides; they are excluded by default and from the public
production build.

## Generated content

`predev`, `prebuild`, `precheck-types`, and `pretest` run `bun run sync`. The sync writes two ignored inputs:

- `sync:changelog` converts `framework/CHANGELOG.md` to the changelog page.
- `sync:component-docs` reads the component examples and `public/r/*.json` into `src/generated/component-docs-content.ts`.

Refresh `public/r/*.json` first with `bun run --cwd framework/packages/components registry:build` when component registry content changes. `bun run changelog:draft` previews public framework commits for the next changelog entry.

## Operations

`bun run health` checks the deployed Worker's `/api/health` response. `bun run cf-typegen` refreshes Cloudflare binding types. `bun run deploy:prod` builds with gated Platform API docs disabled and deploys through Wrangler; run it only through the authorized release workflow.

The public package is MIT licensed. See [LICENSE](../../LICENSE), [CONTRIBUTING.md](../../CONTRIBUTING.md), and [CODE_OF_CONDUCT.md](../../CODE_OF_CONDUCT.md).

# Contributing to Asterdoc

Thank you for your interest in contributing to Asterdoc! We welcome contributions from the community and are excited to have you here.

## Code of Conduct

We are committed to providing a welcoming and inclusive environment for all contributors. We expect all participants to:

- Be respectful and considerate in communication
- Accept constructive criticism gracefully
- Focus on what is best for the community and project
- Show empathy towards other community members

## Getting Started

### Prerequisites

- Node.js 24.14 or later (the CLI needs it; the published packages run on Node 20 or later, the AI integration packages on Node 22 or later)
- Bun, at the version in `packageManager` of the root `package.json`

### Development Setup

1. **Fork the repository** on GitHub

2. **Clone your fork**:
   ```bash
   git clone https://github.com/YOUR_USERNAME/asterdoc.git
   cd asterdoc
   ```

3. **Install dependencies**:
   ```bash
   bun install --frozen-lockfile
   ```

   The workspace fields of the root `package.json` and `bun.lock` are generated in the Asterdoc monorepo, which this repository is published from, by `bun run framework:workspace`. They change only there. Leave them out of your pull request. If your change needs a new or different dependency, say so in the pull request, and a maintainer will make the change in the monorepo.

4. **Build all packages**:
   ```bash
   bun run build
   ```

5. **Run tests**:
   ```bash
   bun run test
   ```

### Development Workflow

This is a Turborepo monorepo containing multiple packages. Common commands:

- `bun run build` - Build all packages
- `bun run dev` - Start development mode
- `bun run test` - Run all tests
- `bun run lint` - Lint all packages
- `bun run check-types` - Type check all packages
- `bun run clean` - Clean build outputs

## How to Contribute

### When to Open an Issue First

Please open an issue **before** starting work on:

- New features
- Major changes or refactoring
- Bug reports (to discuss the problem and proposed solution)

This helps us coordinate efforts and ensure your work aligns with the project's direction.

### When Direct PRs Are Welcome

You can submit a PR directly for:

- Typo fixes
- Documentation improvements
- Minor code improvements
- Fixing broken links

### Pull Request Process

1. **Create a feature branch** from `main`:
   ```bash
   git checkout -b feature/your-feature-name
   ```

2. **Make your changes** following our code standards (see below)

3. **Write tests** for your changes when applicable

4. **Ensure all tests pass**:
   ```bash
   bun run test
   ```

5. **Run lint and type checks**:
   ```bash
   bun run lint
   bun run check-types
   ```

6. **Commit your changes** using Conventional Commits format (see below)

7. **Push to your fork** and submit a pull request to the `main` branch

8. **Wait for review** - maintainers will review your PR and may request changes

## Code Standards

### Testing Requirements

- All new features must include tests
- Bug fixes should include tests when applicable
- All existing tests must pass before a PR can be merged

### Code Formatting

We format with `bun fmt`. Run `bun run format` to format your changes, `bun run format:check` to check them, and `bun run lint` to lint with `bun lint`. Lint rules live in the `[lint]` section of `bunfig.toml`.

### Commit Message Convention

We follow [Conventional Commits](https://www.conventionalcommits.org/):

- `feat: add new feature` - A new feature
- `fix: correct bug in X` - A bug fix
- `docs: update README` - Documentation changes
- `test: add tests for Y` - Adding or updating tests
- `refactor: restructure Z` - Code changes that neither fix bugs nor add features
- `chore: update dependencies` - Maintenance tasks
- `perf: improve performance of X` - Performance improvements

If your change affects a specific package, include it in the scope:

```
feat(core): add validation utility
fix(render): correct PDF form field rendering
docs(schemas): update artifact schema documentation
```

### Changelog Entries

Add each user-visible change to the `[Unreleased]` section of `CHANGELOG.md`.

- Write one short line in user terms: what changed and why it matters.
- Mark breaking changes and state exactly what the user must do.
- Leave out internal refactors, tests, and documentation-only changes.
- Group related changes instead of recording implementation steps or cause-and-effect history.

## Project Structure

```
apps/
└── docs/              # Documentation site

packages/
├── core/              # Core framework - schemas, builders, validation
├── types/             # Core types and interfaces
├── schemas/           # JSON Schema definitions
├── sdk/               # Umbrella SDK package
├── render/            # Text, PDF, and DOCX rendering
├── build-types/       # Builds the published type declarations (internal)
├── consumer-types/    # Type-checks the packed packages as a user would (internal)
└── typescript-config/ # Shared TypeScript config (internal)
```

## Publishing & Release Process (Maintainers)

### GitHub Secrets Configuration

Before the first release, configure the following GitHub secrets:

1. **NPM_TOKEN** (Required for publishing to NPM):
   - Generate an NPM access token with publish permissions from [npmjs.com](https://www.npmjs.com/)
   - Go to your repository's **Settings > Secrets and variables > Actions**
   - Click **New repository secret**
   - Name: `NPM_TOKEN`
   - Value: Your NPM automation token

2. **GITHUB_TOKEN** (Automatically provided by GitHub):
   - No configuration needed - GitHub automatically provides this token for workflows

### Release Workflow

Maintainers release from the Asterdoc monorepo. All packages get the same version, and each release updates the CHANGELOG, npm and the GitHub releases. Pull requests need no version change.

## Questions or Need Help?

- Open an issue on [GitHub](https://github.com/asterdoc/asterdoc/issues)
- Start a discussion on [GitHub Discussions](https://github.com/asterdoc/asterdoc/discussions)

## License

By contributing to Asterdoc, you agree that your contributions will be licensed under the MIT License.

---

Thank you for contributing to Asterdoc! 🎉

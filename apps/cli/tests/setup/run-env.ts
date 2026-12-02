const missing = (name: string, setup: string) =>
  new Error(
    `${name} is not set. The CLI tests read it from the global setup in ${setup}; run them with 'bun run test', which runs bun-test-budget with that setup.`,
  )

export const TEST_REGISTRY_URL = 'TEST_REGISTRY_URL'
export const TEST_HOME_ROOT = 'ASTERDOC_TEST_HOME_ROOT'
export const BUILT_CLI_CHECKED = 'ASTERDOC_TEST_BUILT_CLI_CHECKED'

function required(name: string, setup: string): string {
  const value = process.env[name]
  if (!value) throw missing(name, setup)
  return value
}

export const testRegistryUrl = (): string => required(TEST_REGISTRY_URL, 'tests/setup/test-registry-server.ts')
export const testHomeRoot = (): string => required(TEST_HOME_ROOT, 'tests/setup/test-home.ts')
export const builtCliChecked = (): string => required(BUILT_CLI_CHECKED, 'tests/setup/built-cli.ts')

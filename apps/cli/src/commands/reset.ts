import { Command } from 'commander'
import kleur from 'kleur'
import ora from 'ora'
import prompts from 'prompts'
import { LocalFileSystem } from '../utils/local-fs.js'
import { asterdocHomePath, userHomeDir } from '../utils/home.js'

import type { GlobalConfig } from '@asterdoc/schemas'
import { registryClient } from '../utils/registry-client.js'
import { configManager } from '../utils/config.js'
import { formatBytes } from '../utils/format.js'
import { brandColorBold } from '../constants.js'

/**
 * Global storage for ~/.asterdoc operations
 */
const globalStorage = new LocalFileSystem(userHomeDir())

/**
 * Format bytes to human-readable string
 */
/**
 * Get directory size recursively using storage
 */
async function getDirectorySize(dirPath: string): Promise<number> {
  let totalSize = 0

  try {
    const entries = await globalStorage.listFiles(dirPath)

    for (const entryName of entries) {
      const entryPath = globalStorage.joinPath(dirPath, entryName)
      try {
        const stat = await globalStorage.stat(entryPath)
        if (stat.isDirectory) {
          totalSize += await getDirectorySize(entryPath)
        } else {
          totalSize += stat.size
        }
      } catch {
        // Ignore stat errors
      }
    }
  } catch {
    // Directory doesn't exist or can't be read
  }

  return totalSize
}

/**
 * Create the 'reset' command
 * Factory reset for Asterdoc CLI
 */
export function createResetCommand(): Command {
  const reset = new Command('reset')

  reset
    .description('Reset Asterdoc CLI to factory defaults (clears global config and cache)')
    .option('-y, --yes', 'Skip confirmation prompt')
    .option('--keep-registries', 'Keep registry configurations')
    .option('--keep-cache', 'Keep cached data')
    .action(async (options: { yes?: boolean; keepRegistries?: boolean; keepCache?: boolean }) => {
      const spinner = ora()

      try {
        // Gather information about what will be deleted
        console.log()
        console.log(brandColorBold('Asterdoc CLI Reset'))
        console.log()

        // Check what exists
        let configExists = false
        let cacheSize = 0

        configExists = await globalStorage.exists(asterdocHomePath('config.json'))

        // Read the current config before anything is cleared, so a config the
        // CLI cannot read stops the reset with nothing changed.
        const currentConfig = await configManager.loadGlobalConfig()
        const cacheDirectory = await configManager.getCacheDirectory()

        if (!options.keepCache) {
          cacheSize = await getDirectorySize(cacheDirectory)
        }

        // Show what will be affected
        console.log(kleur.gray('This will:'))
        console.log(kleur.cyan('  • Create fresh default config (~/.asterdoc/config.json)'))

        if (!options.keepRegistries) {
          if (configExists) {
            console.log(kleur.yellow('    - Registry configurations will be removed'))
          }
        } else {
          console.log(kleur.gray('    - Registry configurations will be preserved'))
        }

        if (!options.keepCache) {
          if (cacheSize > 0) {
            console.log(kleur.yellow(`  • Clear cache (${cacheDirectory}) - ${formatBytes(cacheSize)}`))
          } else {
            console.log(kleur.gray('  • Clear cache (currently empty)'))
          }
        } else {
          console.log(kleur.gray('  • Keep cached data'))
        }

        console.log()

        // Confirm unless --yes
        if (!options.yes) {
          const { confirmed } = await prompts({
            type: 'confirm',
            name: 'confirmed',
            message: 'Are you sure you want to reset?',
            initial: false,
          })

          if (!confirmed) {
            console.log(kleur.gray('Reset cancelled.'))
            return
          }
        }

        console.log()

        // Clear cache
        if (!options.keepCache) {
          spinner.start('Clearing cache...')
          await registryClient.initCache({ directory: cacheDirectory })
          const cacheResult = await registryClient.clearCache()
          if (cacheResult.deleted > 0) {
            spinner.succeed(`Cleared ${cacheResult.deleted} cached ${cacheResult.deleted === 1 ? 'entry' : 'entries'}`)
          } else {
            spinner.succeed('Cache cleared')
          }
        }

        // Preserve user preferences from existing config
        const existingRegistries: GlobalConfig['registries'] | undefined = options.keepRegistries
          ? currentConfig.registries
          : undefined
        const existingTelemetryEnabled = currentConfig.telemetry?.enabled
        const existingAnonymousId = currentConfig.anonymousId

        // Create fresh default config
        spinner.start('Creating default configuration...')

        // Default config with recommended settings
        const defaultConfig: GlobalConfig = {
          registries: existingRegistries ?? {},
          defaults: {
            output: 'json' as const,
            artifactsDir: 'artifacts',
          },
          cache: {
            ttl: 3600, // 1 hour default
          },
          ...(existingTelemetryEnabled !== undefined && { telemetry: { enabled: existingTelemetryEnabled } }),
          // Preserve anonymous ID across resets
          ...(existingAnonymousId && { anonymousId: existingAnonymousId }),
        }

        await configManager.saveGlobalConfig(defaultConfig)
        spinner.succeed('Created default configuration')

        console.log()
        console.log(kleur.green('✓') + ' Asterdoc CLI has been reset to factory defaults')
        console.log()
        console.log(kleur.gray('Default settings:'))
        console.log(kleur.gray('  Output format: json'))
        console.log(kleur.gray('  Artifacts directory: artifacts'))
        console.log(kleur.gray('  Cache TTL: 3600s (1 hour)'))
        console.log(kleur.gray('  Cache directory: ~/.asterdoc/cache'))
        console.log(kleur.gray(`  Telemetry: ${defaultConfig.telemetry?.enabled === true ? 'enabled' : 'disabled'}`))
        if (existingRegistries && Object.keys(existingRegistries).length > 0) {
          console.log(kleur.gray(`  Registries: ${Object.keys(existingRegistries).length} preserved`))
        } else {
          console.log()
          console.log(kleur.gray('Run `asterdoc registry add` to configure registries'))
        }
      } catch (error) {
        spinner.fail('Reset failed')
        console.error(kleur.red(error instanceof Error ? error.message : String(error)))
        process.exitCode = 1
      }
    })

  return reset
}

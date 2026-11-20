import { Command } from 'commander'
import kleur from 'kleur'
import { initProxy } from './utils/proxy.js'
import { checkForUpdate, printUpdateNotice } from './utils/update-notifier.js'
import { brandColorBold, VERSION } from './constants.js'
import { configureGroupedHelp, type CommandGroup } from './utils/help-formatter.js'
import { commandEntries } from './command-map.js'
import { CliExit } from './utils/exit.js'

// Configure proxy from env vars before any fetch calls
initProxy()

// Fire-and-forget update check (non-blocking, respects proxy)
checkForUpdate()

const program = new Command()

program
  .name('asterdoc')
  .description(brandColorBold('Asterdoc CLI') + kleur.gray(' — Registry-first artifact manager'))
  .version(VERSION, '-v, --version', 'Display version number')
  .helpOption('-h, --help', 'Display help for command')
  .option('--no-telemetry', 'Disable telemetry for this invocation')

// Normalize every root-level help spelling to `<command> --help`.
const rawArgs = process.argv.slice(2)
const helpIndex = rawArgs.findIndex((a) => !a.startsWith('-'))
let args =
  rawArgs[helpIndex] === 'help' ? [...rawArgs.slice(0, helpIndex), ...rawArgs.slice(helpIndex + 1), '--help'] : rawArgs
if ((args[0] === '-h' || args[0] === '--help') && args[1] && !args[1].startsWith('-')) {
  args = [args[1], ...args.slice(2), '--help']
}
const firstPositional = args.find((a) => !a.startsWith('-'))

// Look up command by name or alias
const entry = firstPositional
  ? commandEntries.find((e) => e.name === firstPositional || e.aliases?.includes(firstPositional))
  : null

if (entry) {
  // Load only the requested command
  const cmd = await entry.load()
  program.addCommand(cmd)
} else {
  // No known command specified — build lightweight stubs for help display
  const groupOrder = ['Registry', 'Artifacts', 'Project', 'Settings'] as const
  const groupMap = new Map<string, Command[]>()

  for (const e of commandEntries) {
    const stub = new Command(e.name).description(e.description)
    if (e.aliases) for (const a of e.aliases) stub.alias(a)
    program.addCommand(stub)
    const list = groupMap.get(e.group) ?? []
    list.push(stub)
    groupMap.set(e.group, list)
  }

  const commandGroups: CommandGroup[] = groupOrder
    .filter((g) => groupMap.has(g))
    .map((g) => ({ name: g, commands: groupMap.get(g)! }))

  configureGroupedHelp(program, commandGroups)
}

if (firstPositional && !entry) {
  process.stderr.write(`error: unknown command '${firstPositional}'\n`)
  process.exitCode = 1
} else {
  // Handle unknown commands
  program.on('command:*', (operands) => {
    console.error(kleur.red(`error: unknown command '${operands[0]}'`))
    console.log()
    console.log(kleur.gray(`Run ${kleur.white('asterdoc -h')} to see a list of available commands.`))
    process.exitCode = 1
  })

  // Bridge --no-telemetry flag to env var before commands run
  program.hook('preAction', () => {
    if (program.opts().telemetry === false) {
      process.env.ASTERDOC_TELEMETRY_DISABLED = '1'
    }
  })

  try {
    await program.parseAsync(args, { from: 'user' })
  } catch (error) {
    if (error instanceof CliExit) {
      process.exitCode = error.exitCode
    } else {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
      process.exitCode = 1
    }
  }
  printUpdateNotice()
}

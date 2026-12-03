# @asterdoc/build-types

Internal. Builds the `.d.ts` files that a framework package publishes.

`tsdown` builds the JavaScript. `build-types` then runs the package's own TypeScript compiler and bundles the result into one declaration file per entry, with shared parts in their own files. It reads the entries from `tsdown.config.ts`. Packages in `dependencies` and `peerDependencies` stay imports; all other types are bundled.

Do not write `export type * from '<another package>'` in a package that uses `build-types`: the bundler cannot see the names behind it. Name the types. `@asterdoc/consumer-types` fails on packages that have this fault.

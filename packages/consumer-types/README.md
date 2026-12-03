# @asterdoc/consumer-types

Internal. Packs every public library and type-checks the tarballs as a user's project would: TypeScript 6 and 7, with `bundler`, `node16` and `nodenext` module resolution and `skipLibCheck: false`.

It runs with the framework tests, in the release check and in the publish workflow. Errors inside another company's types do not count.

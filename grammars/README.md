# Grammars

WebAssembly grammars loaded by `web-tree-sitter`.

| File | Source | Version | License |
|---|---|---|---|
| `tree-sitter-java.wasm` | npm package `tree-sitter-java` | 0.23.5 | MIT |

The file is vendored, not installed, because the npm package runs a native build step on install. To update it, download the package tarball (`npm pack tree-sitter-java@<version>`), copy `tree-sitter-java.wasm` here, update the table, and run `npm test`. Use a `web-tree-sitter` version that can load the new file.

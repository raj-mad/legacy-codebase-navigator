# Grammars

WebAssembly grammars loaded by `web-tree-sitter`.

| File | Source | Version | License |
|---|---|---|---|
| `tree-sitter-java.wasm` | npm package `tree-sitter-java` | 0.23.5 | MIT |
| `tree-sitter-rust.wasm` | npm package `tree-sitter-rust` | 0.24.0 | MIT |

The file is vendored, not installed, because the npm package runs a native build step on install. To update it, download the package tarball (`npm pack tree-sitter-<language>@<version>`), copy the `.wasm` file here, update the table, and run `npm test`. Use a `web-tree-sitter` version that can load the new file.

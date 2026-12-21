# Architecture

```
            ┌──────────────── luno (app) ────────────────┐
            │  CLI today · native window shell (planned) │
            └───────┬───────────────┬────────────────┬───┘
                    │               │                │
              browser (model)   ai (control plane)   privacy/blocker
   Profiles · Spaces · tabs     Grant · Session       FilterEngine
   split · peek · cmd bar       Host (automation) ──► MCP server
   workspace persistence        computer-use gate
                    │               │
                    └──────┬────────┘
                           ▼
        engine:  html → dom → css → accessibility      security (url/origin)
                 (js · wasm · layout · paint · net · media: not yet)
```

* **`browser`** is UI-agnostic and deterministic (time is injected with `tick`), so every
  behaviour is unit-testable without a window.
* **`ai::host::Host`** owns the browser, the loaded pages and the control plane. Every public
  method goes through `gate()` (capabilities → scope → URL/terminal extras) then logs the outcome.
* **`PageSource`** is the seam where the network stack lands. `file://`, `http://` and `https://` load.
* **Process model (target):** UI, network, GPU and storage processes plus one sandboxed renderer
  per site; web content has no route to the automation API, MCP, other Spaces or the OS.
  Nothing is isolated yet because there is no renderer.
* **Dependency policy:** engine, layout, rendering, HTTP and the shell are written in-tree. TLS and
  the system trust store come from `rustls` (+ `ring`) and `rustls-native-certs`, because writing
  and auditing cryptography ourselves is not a good use of a security-sensitive project. Every
  third-party crate must appear in `scripts/third-party.txt`; `unsafe` is forbidden in luno's own
  code. Both enforced in CI.

## Pinned toolchain / reproducibility
`rust-toolchain.toml` pins Rust 1.97.0; CI reads it. `Cargo.lock` is committed and every CI build uses `--locked`.
`release` profile: LTO, 1 codegen unit, `panic=abort`, stripped.

# FFL binding maintenance

[Project overview](../README.md) · [Developer guide](../guides/development.md)

[APEBind](https://github.com/nuwainfo/apebind) generates JavaScript bindings for portable command-line executables. This project uses it to translate structured operations into FastFileLink CLI arguments and process calls.

## Contract and generated code

| File | Responsibility |
| --- | --- |
| [`ffl.apebind.yaml`](ffl.apebind.yaml) | Reviewed semantic contract for generation |
| [`ffl.commands.yaml`](ffl.commands.yaml) | Explicit discovery seeds for hidden CLI commands |
| [`ffl.discovered.apebind.yaml`](ffl.discovered.apebind.yaml) | CLI discovery evidence used to review engine changes |

FFL-specific behavior belongs in the semantic contract or the handwritten SDK. APEBind provides reusable command discovery and binding generation.

## Update the engine and regenerate the binding

Install APEBind and make `apebind` available on PATH. Start from the repository root with the new executable.

1. Inspect the new FFL CLI:

   ```bash
   scripts/inspect.sh /path/to/ffl.com
   ```

   PowerShell:

   ```powershell
   scripts/inspect.ps1 C:\path\to\ffl.com
   ```

   For a custom APEBind location, use the `APEBIND` environment variable in POSIX shells or the `-APEBind` script parameter in PowerShell.

2. Review the discovery diff and merge intentional CLI changes into `ffl.apebind.yaml`. The semantic contract is the authoritative input to generation.

3. Regenerate the binding:

   ```bash
   scripts/regenerate.sh /path/to/ffl.com
   ```

   PowerShell:

   ```powershell
   scripts/regenerate.ps1 C:\path\to\ffl.com
   ```

   The scripts replace the generated files in `src/ffl/` (`_generated`, `_operations`, `_host_node`, `_runtime`, including their TypeScript declarations) and the bundled `bin/ffl.com`. They also update the executable checksum through generation.

4. Review the generated diff, retain executable permissions on the native binary, and update the handwritten public client and its declarations for intentional public API changes. Other CLI options remain accessible through `raw()`.
5. Continue with [Playground asset publication and testing](../guides/development.md#publish-a-new-sdk-or-engine-revision) to deploy the matching engine and browser SDK.

Keep generated files reproducible from the reviewed contract and supplied executable.

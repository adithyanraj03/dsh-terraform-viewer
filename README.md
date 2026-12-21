# dsh-terraform-viewer

Terraform file previews for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), in the Files tab's right-sidebar document preview — not as a separate workspace tab.

![Terraform plan overview in the dsh Files preview](assets/preview-plan.png)

## What it does

- Click a `.tf`, `.tofu` or `.tfvars` file in the Files tree. It opens as **formatted, syntax-highlighted HCL** using Terraform's own formatter. The preview is read-only and never rewrites the file. The tab chip and preview header show the Terraform mark; the header says which Terraform version formatted it.
- Click a `.tfplan` file. It opens with **Overview** and **Code** modes. Overview has clickable action counts, filters, search, destructive-first ordering, before/after attribute values, moved/imported/forgotten resources, drift, outputs and checks. Sensitive values stay masked until revealed one at a time.
- **Code** shows a JSON plan as the sanitized plan model, so secrets hidden by Overview cannot reappear in Code. For a text plan it shows Terraform's text plan, where Terraform itself masks sensitive values.
- **Compare** the current plan with another plan in the workspace from the Overview.
- **Run plan** from an HCL preview runs `terraform init` when needed and then `terraform plan` in that file's module, shows progress and the latest log lines, supports Cancel, and displays the resulting plan inline. It never runs `apply`.
- A missing Terraform is downloaded automatically into the plugin's data directory when formatting or a plan needs it. The version is pinned; a binary `.tfplan` uses the version that wrote it when one is available.

![Formatted HCL preview with Terraform logo](assets/preview-hcl.png)

![Plan Code mode with sensitive values masked](assets/preview-plan-code.png)

## Install

The GitHub install works before the npm release:

```sh
dsh plugin --profile web add github:adithyanraj03/dsh-terraform-viewer
dsh --profile web
```

Once published, the short form is:

```sh
dsh plugin --profile web add dsh-terraform-viewer
```

In the desktop app, open **Plugins → Add plugin** and paste:

```text
https://github.com/adithyanraj03/dsh-terraform-viewer
```

The plugin requires DeepSeek Harness 0.3.0-rc.4 or later.

## How to use it

1. Open **Files** in the right sidebar and click a `.tf` file. The preview formats it with Terraform; the source file on disk is unchanged.
2. Click **Run plan** in that HCL preview (optional). The preview shows the job's stage and log. When it finishes, the plan opens inline; **Back to HCL** returns to the source preview.
3. Click a `.tfplan` file directly to open its Overview. Use the **Overview / Code** switch at the upper right of the preview.
4. Pick another plan under **Compare with another plan** to compare actions and changed attributes.

### Which plan filenames get the plan preview?

The previewer is chosen by filename suffix:

- `.tfplan` — the normal binary plan; and
- compound suffixes such as `foo.plan.json`, `foo.tfplan.json`, `foo.plan.txt` and `foo.tfplan.txt`.

A file literally named `plan.json` has only the `.json` suffix, so DSH's normal Code preview owns it. Rename it to something like `main.plan.json` to open it in the Terraform plan overview. Likewise, a file named exactly `tfplan` without a dot is not matched by the document-preview registry.

Text plan logs and JSON plans can still be opened through the workspace API; their parsed content appears in the same plan model. The automatic preview matching above is a DSH extension-suffix limitation, not content detection.

## Terraform version and downloads

The default pinned version is **Terraform 1.17.3**; OpenTofu's default is **1.13.12**. On first need the host half:

1. uses an explicitly configured executable, then a matching Terraform on `PATH`;
2. for an existing `.tfplan`, reads the writer's tool and version and requires that version;
3. downloads the official release for the current OS/architecture into
   `<DSH_HOME>/terraform-viewer/terraform/<version>/<platform>_<arch>/` (or `tofu/<version>/...` for OpenTofu);
4. verifies the published SHA-256 checksum, extracts only the executable, and checks its version.

The download is shared by concurrent callers and does not use a `postinstall` script, a shell, admin rights, or `PATH` changes. On Windows, DSH's home can carry a Low mandatory integrity label; the managed version directory is raised to Medium so Terraform is allowed to write its temporary plan file. If a host policy still blocks plan-file writes, the runner falls back to Terraform's text plan output for that run.

OpenTofu binary plans also auto-download the exact writer version from `github.com/opentofu/opentofu/releases`, verified against `tofu_<version>_SHA256SUMS`. A system `tofu` on `PATH` or a configured `tofuPath` is used first when its version matches. **Run plan** still runs Terraform; OpenTofu is used for reading OpenTofu-written binary plans. Reading a binary plan still requires the matching provider schemas (normally the plan folder's `.terraform`); opening a plan does not run `init` for you, but **Run plan** does.

## Configuration

All fields are optional on the bundle row:

| Field | Default | Meaning |
|---|---:|---|
| `terraformPath` | — | Explicit Terraform executable; takes priority over version selection. |
| `tofuPath` | — | Explicit OpenTofu executable for `.tfplan` files written by OpenTofu. |
| `terraformVersion` | `1.17.3` | Version used for formatting and new plans. |
| `tofuVersion` | `1.13.12` | OpenTofu version used when a plan does not name its writer version. |
| `autoInstall` | `true` | Download a missing Terraform or OpenTofu release; `false` only reports the missing tool. |
| `autoInit` | `true` | Run `init` before a **Run plan** when the module has no `.terraform` directory. |
| `planArgs` | `[]` | Extra `terraform plan` arguments, e.g. `["-var-file=prod.tfvars"]`. Output redirection, state flags, `-chdir`, `-input`, and JSON mode are refused. |
| `dataDir` | `<DSH_HOME>/terraform-viewer` | Where managed releases live. |
| `showTimeoutMs` | `60000` | Deadline for `terraform show -json`. |
| `planTimeoutMs` | `900000` | Deadline for **Run plan**. |

Example:

```yaml
- id: dsh-terraform-viewer
  config:
    planArgs: ["-var-file=prod.tfvars"]
```

## Safety and limits

- **Read-only HCL preview.** Formatting is done on stdin with `terraform fmt -`; the formatter never writes the file. Code and plan previews are also read-only.
- **Explicit execution.** Terraform runs only after **Run plan** is clicked. It runs in the file's module folder and inherits the DSH process environment. A plan can call cloud APIs and acquire state locks; `-lock=false` is used on Windows so Cancel can end it cleanly. No `apply` or `destroy` is ever invoked.
- **Sensitive values.** Overview masks sensitive values until revealed per value. Copy as Markdown keeps them masked. JSON Code mode is generated from the masked plan model, not the raw `terraform show -json` payload, so hidden values do not appear there.
- **Workspace confinement.** File paths come from the document preview or a workspace-relative path and are resolved inside the session workspace. Extra `planArgs` are validated; commands use an argument array and never a shell.
- **Temporary files.** Run Plan writes its temporary plan in the OS temporary directory and removes it in `finally`. The loaded plan remains only in host memory and is not logged or persisted.
- **Limits.** Text plans are parsed best-effort; prefer plan JSON or binary `.tfplan`. Very large plans may hit DSH's document-preview byte limit. The plan filename rule is described above. This is not an editor, HCL language server, or a Terraform provider/state manager.
- **License notices.** The plan parser is derived from the MIT-licensed Terraform Plan Viewer project; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Terraform is a HashiCorp trademark; this plugin is not affiliated with HashiCorp.

## Development

```sh
npm install
npm run build
npm test
```

The repository ships its built `lib/` files, so installation needs no build step. `npm run build` bundles the MIT plan core from `vendor/terraform-plan-viewer/` and the browser half from `src/client/index.jsx`.

The host half registers one Typert remote (`terraformViewer`) and owns all filesystem, plan-value and Terraform-process work. The browser half registers two `ctx.documentPreviews` implementations and their bodies in the keyed `sidebar.right.tab.document` slot:

| Preview | Matches | Body |
|---|---|---|
| `Terraform HCL` | `.tf`, `.tofu`, `.tfvars` | Formats on stdin, highlights HCL, offers **Run plan**. |
| `Terraform plan` | `.tfplan`, `*.tfplan.json`, `*.tfplan.txt`, `*.plan.json`, `*.plan.txt` | Loads the plan by resource address; Overview / Code; Compare. |

Verified on DSH 0.3.0-rc.4 (Windows 11, Node 22): preview dispatch from the Files tab, formatting with a managed Terraform 1.17.3, a binary plan read via `terraform show -json`, an OpenTofu 1.13.1 plan read after its automatic download via `tofu show -json`, inline Run plan, sanitized Code mode, and the Terraform logo in both the tab chip and the preview header.

## License

MIT. See [LICENSE](LICENSE) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The upstream Terraform Plan Viewer core is MIT-licensed and lives under `vendor/terraform-plan-viewer/` with its original license.

---
layout: default
title: dsh-terraform-viewer
---

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/banner-dark.png?v=2">
  <img alt="dsh-terraform-viewer" src="assets/banner-light.png?v=2" width="1012">
</picture>

<br>

# dsh-terraform-viewer

![language](https://img.shields.io/badge/language-javascript-f7dc6f) ![license](https://img.shields.io/badge/license-MIT-blue) ![node](https://img.shields.io/badge/node-%E2%89%A5%2022-brightgreen) ![dsh](https://img.shields.io/badge/dsh-0.3.0--rc.4-orange) ![previews](https://img.shields.io/badge/previews-Files_tab-blueviolet) ![tests](https://img.shields.io/badge/tests-passing-brightgreen)

A [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) plugin for Terraform files in the Files tab's right-sidebar document preview — formatted HCL, an edit mode, and `.tfplan` review, without a separate workspace tab.

[Project site](https://adithyanraj03.github.io/dsh-terraform-viewer/) · [GitHub source](https://github.com/adithyanraj03/dsh-terraform-viewer)

![Terraform plan overview in the dsh Files preview](assets/preview-plan.png)

## What it does

- Click a `.tf`, `.tofu` or `.tfvars` file in the Files tree. It opens as **formatted, syntax-highlighted HCL** using Terraform's own formatter. The tab chip and preview header show the Terraform mark; the header says which Terraform version formatted it.
- **Edit mode:** press **Edit** to open a CodeMirror editor with HCL syntax colors, line numbers, bracket auto-closing/matching, undo/redo, search, and keyword completion. `Ctrl/Cmd+S` saves, Tab indents, and Enter accepts a completion when its popup is open. **Cancel** discards the draft; **Format** runs `terraform fmt` on it before saving. Saving is explicit; a read-only preview never writes the file.
- Click a `.tfplan` file. It opens with **Overview** and **Code** modes. Overview has clickable action counts, filters, search, destructive-first ordering, before/after attribute values, moved/imported/forgotten resources, drift, outputs and checks. Sensitive values stay masked until revealed one at a time.
- **Code** shows a JSON plan as the sanitized plan model, so secrets hidden by Overview cannot reappear in Code. For a text plan it shows Terraform's text plan, where Terraform itself masks sensitive values.
- **Compare** the current plan with another plan in the workspace from the Overview.
- Missing Terraform or OpenTofu is downloaded automatically from the official release service into the plugin's data directory. Releases are version-pinned and SHA-256 checked; binary `.tfplan` files select the tool and exact version that wrote them.

![HCL preview with Terraform logo and edit control](assets/preview-hcl.png)

![HCL edit mode with Save, Cancel and Format](assets/preview-hcl-edit.png)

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
2. Press **Edit** to edit the formatted HCL. **Save** writes the draft to the original file inside the session workspace. **Cancel** leaves the file untouched.
3. Click a `.tfplan` file directly to open its Overview. Use the **Overview / Code** switch at the upper right of the preview.
4. Pick another plan under **Compare with another plan** to compare actions and changed attributes.

### Which plan filenames get the plan preview?

The previewer is chosen by filename suffix:

- `.tfplan` — the normal binary plan; and
- compound suffixes such as `foo.plan.json`, `foo.tfplan.json`, `foo.plan.txt` and `foo.tfplan.txt`.

A file literally named `plan.json` has only the `.json` suffix, so DSH's normal Code preview owns it. Rename it to something like `main.plan.json` to open it in the Terraform plan overview. Likewise, a file named exactly `tfplan` without a dot is not matched by the document-preview registry. The automatic preview matching is a DSH extension-suffix limitation, not content detection.

## Terraform version and downloads

The default pinned version is **Terraform 1.17.3**; OpenTofu's default is **1.13.12**. On first need the host half:

1. uses an explicitly configured executable, then a matching executable on `PATH`;
2. for an existing binary `.tfplan`, reads the writer's tool and version and requires that version;
3. downloads the official release for the current OS/architecture into
   `<DSH_HOME>/terraform-viewer/terraform/<version>/<platform>_<arch>/` (or `tofu/<version>/...` for OpenTofu);
4. verifies the published SHA-256 checksum, extracts only the executable, and checks its version.

Terraform comes from `releases.hashicorp.com`; OpenTofu comes from `github.com/opentofu/opentofu/releases`. The download is shared by concurrent callers and does not use a `postinstall` script, a shell, admin rights, or `PATH` changes. On Windows, DSH's home can carry a Low mandatory integrity label; the managed version directory is raised to Medium so the tool can run with normal write access. A system `tofu` on `PATH` or a configured `tofuPath` is used first when its version matches.

Reading a binary plan still requires the matching provider schemas (normally the plan folder's `.terraform`). Opening a plan is read-only and does not run `terraform init`.

## Configuration

All fields are optional on the bundle row:

| Field | Default | Meaning |
|---|---:|---|
| `terraformPath` | — | Explicit Terraform executable; overrides auto-selection. |
| `tofuPath` | — | Explicit OpenTofu executable for `.tfplan` files written by OpenTofu. |
| `terraformVersion` | `1.17.3` | Version used for HCL formatting. |
| `tofuVersion` | `1.13.12` | OpenTofu version used when a plan does not name its writer version. |
| `autoInstall` | `true` | Download a missing Terraform or OpenTofu release; `false` only reports the missing tool. |
| `dataDir` | `<DSH_HOME>/terraform-viewer` | Where managed releases live. |
| `showTimeoutMs` | `60000` | Deadline for `terraform show -json` / `tofu show -json`. |

Example:

```yaml
- id: dsh-terraform-viewer
  config:
    autoInstall: false
    terraformPath: "C:\\Tools\\terraform.exe"
```

## Safety and limits

- **Read-only by default.** Formatting is done on stdin with `terraform fmt -`; the preview never writes the file. Editing changes the file only when you press **Save** (or `Ctrl/Cmd+S` in the editor). **Cancel** discards the draft.
- **No provisioning.** The Files-tab preview has no Run plan action and never invokes `apply` or `destroy`. Plan previews read files and run `show -json` only.
- **Sensitive values.** Overview masks sensitive values until revealed per value. Copy as Markdown keeps them masked. JSON Code mode is generated from the masked plan model, not the raw `terraform show -json` payload, so hidden values do not appear there.
- **Workspace confinement.** File paths come from the document preview or a workspace-relative path and are resolved inside the session workspace. Saving is limited to existing regular `.tf`, `.tofu` and `.tfvars` files inside that workspace; symlinks and paths that leave it are refused.
- **Editor, not an LSP.** Edit mode uses CodeMirror 6 with local HCL tokenization, a small Terraform keyword completion list, brackets and history. It does not run a language server or block saving syntactically invalid HCL. The save path preserves a file's original CRLF line endings and BOM when it can.
- **Limits.** Text plans are parsed best-effort; prefer plan JSON or binary `.tfplan`. Very large plans may hit DSH's document-preview byte limit. The plan filename rule is described above. This is not an editor for directories outside the workspace or a Terraform provider/state manager.
- **License notices.** The plan parser is derived from the MIT-licensed Terraform Plan Viewer project; see [THIRD_PARTY_NOTICES.md](https://github.com/adithyanraj03/dsh-terraform-viewer/blob/main/THIRD_PARTY_NOTICES.md). Terraform is a HashiCorp trademark; this plugin is not affiliated with HashiCorp.

## Development

```sh
npm install
npm run build
npm test
```

The repository ships its built `lib/` files, so installation needs no build step. `npm run build` bundles the MIT plan core from `vendor/terraform-plan-viewer/` and the browser half from `src/client/index.jsx`.

The host half registers one Typert remote (`terraformViewer`) and owns all filesystem, plan-value, formatting and save work. The browser half registers two `ctx.documentPreviews` implementations and their bodies in the keyed `sidebar.right.tab.document` slot:

| Preview | Matches | Body |
|---|---|---|
| `Terraform HCL` | `.tf`, `.tofu`, `.tfvars` | Formats on stdin, highlights HCL, toggles edit mode, saves the draft. |
| `Terraform plan` | `.tfplan`, `*.tfplan.json`, `*.tfplan.txt`, `*.plan.json`, `*.plan.txt` | Loads the plan by resource address; Overview / Code; Compare. |

Verified on DSH 0.3.0-rc.4 (Windows 11, Node 22): preview dispatch from the Files tab, formatting with a managed Terraform 1.17.3, editing and saving a `.tf` file, a binary plan read via `terraform show -json`, an OpenTofu 1.13.1 plan read after its automatic download via `tofu show -json`, sanitized Code mode, and the Terraform logo in both the tab chip and the preview header.

## License

MIT. See [LICENSE](https://github.com/adithyanraj03/dsh-terraform-viewer/blob/main/LICENSE) and [THIRD_PARTY_NOTICES.md](https://github.com/adithyanraj03/dsh-terraform-viewer/blob/main/THIRD_PARTY_NOTICES.md). The upstream Terraform Plan Viewer core is MIT-licensed and lives under `vendor/terraform-plan-viewer/` with its original license.

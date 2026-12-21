# Third-party notices

## Terraform Plan Viewer

The pure plan-reading core under `vendor/terraform-plan-viewer/` is derived from
[heyliamme/terraform-plan-viewer](https://github.com/heyliamme/terraform-plan-viewer),
version 0.1.0, licensed under the MIT License.

Copyright (c) 2026 Terraform Plan Viewer contributors

Its original license is reproduced at
[`vendor/terraform-plan-viewer/LICENSE`](vendor/terraform-plan-viewer/LICENSE).
The DSH host, sidebar interface, Terraform runtime manager and HCL workspace
viewer are this project's own work.

Terraform is a trademark of HashiCorp, Inc. This project is not affiliated with
or endorsed by HashiCorp. Terraform binaries are downloaded from HashiCorp's
official release service at the user's request and are not redistributed in
this npm package.

The small Terraform mark used in preview headers is the path published in
[Simple Icons](https://github.com/simple-icons/simple-icons), which is released
under CC0 1.0. The Terraform name and logo remain trademarks of HashiCorp.

## CodeMirror and Lezer

The edit mode bundles CodeMirror 6 (`@codemirror/*`) and `@lezer/highlight`,
MIT-licensed by Marijn Haverbeke and other contributors. Their license text is
at [`vendor/codemirror/LICENSE`](vendor/codemirror/LICENSE).

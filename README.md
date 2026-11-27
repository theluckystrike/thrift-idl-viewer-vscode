# Apache Thrift IDL Inspector for VS Code

Inspect `*.thrift` Apache Thrift IDL files in VS Code without installing the `thrift` compiler or making any network calls. Large RPC service contracts can hide duplicate or negative field IDs, `required` field compatibility hazards, missing `throws` exception definitions, unused structs or enums and missing default values. This extension parses Thrift IDL locally in plain JavaScript with zero CLI or cloud calls.

![Apache Thrift IDL Inspector showing namespaces, services, methods, structs, unions, enums, exceptions, field IDs and static wire-safety findings](images/screenshot.png)

## What it opens

- Any `*.thrift` Apache Thrift IDL file.
- Any open Thrift file via the Command Palette or Explorer context menu (Open in Apache Thrift IDL Inspector).
- Nothing to install, no `thrift` compiler required, no network or cloud calls.

## The free part

- Namespace, include, service, method, struct, union, enum and exception explorer: lists every Thrift declaration in one searchable table with line numbers, member counts and risk badges.
- Field-ID and `required`/`optional` breakdown: flattens every struct, union and exception field with its numeric ID, requiredness, type and default value.
- Service and method inspector: shows each RPC service's methods, parameters, return types, `oneway` flags and `throws` clauses in the detail pane.
- Static compatibility findings: flags duplicate or negative field IDs, `required` field hazards, missing `throws` exception definitions, unused structs or enums and missing default values.

## The Pro tools, with 1 free try

Pro adds the audit, diff and catalog export steps: generate a Markdown Thrift wire-safety and RPC audit for one file or a folder, compare two `.thrift` files in Markdown for breaking RPC, struct, field-ID and exception changes, or export a Markdown and CSV service and method catalog locally. Your first try of each Pro tool is free. Zovo Pro is USD 19 once, and the team licence is USD 59.

## Why not plain text

Reading a 600-line `.thrift` service contract in plain text makes it easy to miss a negative field ID, a `required` field that breaks rolling deployments, or a `throws` clause pointing to an undefined exception. A local inspector puts the service and type explorer, field-ID table and static wire-safety findings on one screen.

## More tools by Zovo

See full docs and install options at [vscode.zovo.one/extensions/zovo-thrift-idl-viewer/](https://vscode.zovo.one/extensions/zovo-thrift-idl-viewer/), browse all Zovo VS Code extensions at [vscode.zovo.one](https://vscode.zovo.one/), or explore [Zovo Pro](https://vscode.zovo.one/pro/).

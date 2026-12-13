# hia-dotnetdoc

`hia-dotnetdoc` is the HIA documentation line for .NET and ASP.NET projects.

It consumes compiler XML documentation, explicit C# source files, first-pass
ASP.NET endpoint surfaces and ASP.NET/Razor markup comments, then converts
those artifacts into HIA-compatible documents. Later layers are expected to
deepen Roslyn semantic extraction, DocFX/SHFB intake, OpenAPI metadata and
richer source-linkage.

## Packages

The six DotNetDoc packages are available on npm as `1.0.1`. This maintenance
release fixes static ASP.NET Minimal API route groups and adds verified explicit
`<inheritdoc/>` summary inheritance for native C# and compiler XML. Each package
ships an API reference, migration guide and ESM TypeScript declarations.

中文：六个 DotNetDoc 包已发行 1.0.1，修复 ASP.NET Minimal API 的静态分组路由，并在原生 C# 和编译器 XML 中支持显式摘要继承。

```sh
npm install --save-dev @hia-doc/dotnetdoc-runner@1.0.1
```

| Package | Purpose |
| --- | --- |
| `@hia-doc/dotnetdoc-spec` | Shared constants for DotNetDoc contracts and member kinds. |
| `@hia-doc/dotnet-xml-doc-extractor` | Parses compiler XML documentation files into `dotnetdoc-xml-doc-extraction`. |
| `@hia-doc/dotnet-source-extractor` | Parses C# source files into `dotnetdoc-csharp-source-extraction`, ASP.NET surfaces into `dotnetdoc-aspnet-endpoint-extraction`, and markup comments into `dotnetdoc-markup-comment-extraction`. |
| `@hia-doc/dotnetdoc-adapter` | Converts DotNetDoc extraction artifacts to HIA document shapes. |
| `@hia-doc/dotnetdoc-runner` | Runs XML documentation inputs from JSON config or CLI and emits producer result manifests. |
| `@hia-doc/dotnetdoc-producer` | Exposes the runner through the HIA documentation producer contract. |

Package references: [spec](packages/dotnetdoc-spec/API.md),
[XML extractor](packages/dotnet-xml-doc-extractor/API.md),
[source extractor](packages/dotnet-source-extractor/API.md),
[adapter](packages/dotnetdoc-adapter/API.md),
[runner and CLI](packages/dotnetdoc-runner/API.md),
[producer](packages/dotnetdoc-producer/API.md).

`npm run check:release-plan` verifies the local six-package inventory without
network access. `release-plan.json` currently marks `local-candidate`;
the published cohort and its verified artifact are recorded in [the release notes](release/README.md).
Passing source tests does not change publication readiness automatically.

## Contracts and Compatibility

Current writers emit configuration and seven domain artifacts at `1.0.0`.
Exact `0.1.0-draft` reading and explicit lossless migration remain available;
unknown identities are rejected. Shared producer SDK `1.0.0` and document source
map `1.1.0` keep independent version boundaries. See [compatibility](COMPATIBILITY.md)
and [contract APIs](docs/contracts.md). These wire identities do not imply a new
npm publication; see the [changelog](CHANGELOG.md) for unreleased changes.

当前写者采用八项自有1.0.0身份，保留精确旧读与显式无损迁移；不会只改旧产物版本号。
共享SDK、源码地图和npm包各自版本化，尚未发布的变更见变更日志。

## Runtime Requirements

Use Node.js 22 or 24. C# source extraction requires the **.NET 10 SDK and runtime**;
install current stable .NET 10 servicing updates. The extractor builds and runs
its own Roslyn helper, so a runtime-only installation is insufficient. XML,
static project discovery, ASP.NET route scans and markup-comment parsing do not
run the helper by themselves.

The repository and source-extractor package select stable .NET 10 SDKs through
`global.json` (`10.0.100`, `latestFeature`, no previews). This selects tooling;
it does not upgrade the target framework of input projects or execute their
MSBuild files. Legacy .NET Framework and .NET 8 source/XML remain readable within
the documented static-analysis limits. See [runtime compatibility and migration](docs/runtime-compatibility.md).

工具环境采用 Node.js 22/24；C# 源码抽取需当前受支持补丁的 .NET 10 SDK 与 runtime，
只有 runtime 不够。包内 SDK 策略与业务项目框架无关，不改写或执行业务项目；
XML、静态项目/端点和标记注释解析本身不启动 Roslyn helper。

## Current Scope

The supported extraction scope is intentionally bounded:

- consume compiler-generated XML documentation files, explicit C# source inputs, ASP.NET surface inputs and markup comment inputs;
- preserve .NET member ids such as `T:`, `M:`, `P:`, `F:`, and `E:`;
- keep XML documentation tags such as `summary`, `remarks`, `param`, `returns`, and `exception`;
- map XML documentation `<lang>` / `<l>` and legacy `div h_type="doc" > para[lang]` locale blocks into HIA field-level `i18n`;
- emit `dotnetdoc-source-relation` when XML documentation and C# source inputs share member ids;
- emit `dotnetdoc-aspnet-endpoint-extraction` for Web Forms pages/controls, controller attribute routes and Minimal API `Map{Verb}` calls;
- emit `dotnetdoc-markup-comment-extraction` for Web Forms `<%-- --%>`, Razor `@* *@` and HTML `<!-- -->` comments in `.aspx`, `.ascx`, `.cshtml` and `.razor` files;
- emit HIA-compatible document artifacts and producer result manifests without embedding private source text.

The Roslyn source extractor parses explicit `.cs` files or statically resolved
project source files and creates a lightweight compilation with declared,
available metadata references. It extracts documented/public declarations,
semantic documentation IDs, XML trivia and source ranges without loading an
MSBuild workspace or building the input project. The ASP.NET endpoint extractor is source-scan based: it records
Web Forms file-system surfaces and common ASP.NET Core route declarations, but
does not yet perform full project compilation, endpoint discovery through the
runtime pipeline, route constraint expansion or OpenAPI generation. Full
MSBuild project-load semantics, unrestricted inherited documentation, DocFX, SHFB project import and
richer runtime source-linkage remain outside the current scope.

Minimal API route templates are resolved from a statically identifiable
`WebApplication` receiver and literal `MapGroup` prefixes. Direct and nested
groups may use single-assignment locals or inline calls. When a route argument
or receiver cannot be proven, the endpoint is omitted and
`DOTNETDOC_ASPNET_MINIMAL_ROUTE_UNRESOLVED` reports the relative file and call
position. Group-level metadata and runtime route registration are outside the
scope of this scan.

Static `.sln`/`.csproj` discovery and declared reference resolution are supported.

The first markup comment extractor is also source-scan based. It treats
server-side comments (`<%-- --%>` and `@* *@`) as documentation-only source and
HTML comments (`<!-- -->`) as client-visible source metadata. It preserves
comment text, syntax kind, visibility, `<lang>` / `<l>` locale markers and
source ranges, but never embeds whole source files.

Minimal API 静态合成可证明的应用接收器、字面量分组前缀及路由。无法确认接收器、前缀或路由表达式时，跳过该端点并报告相对文件和调用位置。分组级元数据及运行时注册不在本扫描范围。

标记层注释第一轮采用轻量源码扫描：Web Forms 的 `<%-- --%>` 与 Razor 的
`@* *@` 视为服务端隐藏的文档化注释，HTML `<!-- -->` 视为客户端可见的
标记注释。产物会保留注释正文、语法类型、可见性、`<lang>` / `<l>` 语言标记与
位置范围，但不会嵌入完整源码。

## XML Locale Markers

DotNetDoc accepts structured locale markers inside ordinary C# XML
documentation comments and compiler-generated XML documentation files:

```xml
/// <summary>
/// <lang>
///   <en>Represents a portal navigation menu.</en>
///   <zh-CN>表示一个门户导航菜单。</zh-CN>
/// </lang>
/// </summary>
```

`<l>` is accepted as a short inline marker for field text such as `param`,
`returns` or `exception`. Legacy Sandcastle-oriented blocks in the form
`<div h_type="doc"><para lang="en">...</para></div>` are accepted as compatible
input. All forms are normalized into `HiaI18nModel.fields`; plain `summary` and
related fields remain as compatibility render caches.

## Development

```bash
npm install
npm run release:gate
```

Generated fixture artifacts are written to `fixtures/out/` and are ignored.

Run the standalone CLI against the bundled fixture:

```bash
npm run smoke:standalone
```

## Release Checks

The published six-package `0.1.12` line adds corrected source locations and readable member signatures, preferring unique exact Roslyn declarations;
XML-only inputs explicitly report unavailable return-type information. XML localized documentation fields remain intact.
中文：六包 `0.1.12` 已发布，修复源码定位；实际源码匹配可补返回类型与参数名，纯XML缺失信息保持明确未知。
The separate HTML renderer/CLI branding and complete-entry upgrade has its own release status in
[the main toolchain release plan](https://github.com/mandolin/HIA-Documentation/blob/main/docs/public-package-release-plan.md).

Before publishing the package set, check the npm registry state:

```bash
npm run release:registry:check
npm run release:registry:preflight
```

`release:registry:preflight` is intentionally conservative. It fails if any
current package version is already present on npm, so a first publish cannot
silently overwrite or duplicate an existing release.

To print the GitHub CLI commands for the manual Trusted Publisher workflow:

```bash
npm run release:trusted-publish:plan
```

To configure npm Trusted Publishers through npm CLI after logging in:

```bash
npm run release:trusted-publish:configure -- --dry-run
npm run release:trusted-publish:configure -- --otp=123456
```

The configure command uses npm 11 through `npx` because Trusted Publisher
management is newer than the minimum npm used by many local Node installs.

After configuration, verify the package-level Trusted Publisher records:

```bash
npm run release:trusted-publish:check
```

This check reads npm package trust records and may require an active npm
WebAuthn/2FA session.

For a normal project, create a `dotnetdoc.config.json`:

```json
{
  "$schema": "https://mandolin.github.io/HIA-Documentation/schemas/dotnetdoc-config-1.0.0.schema.json",
  "schemaVersion": "1.0.0",
  "workspaceRoot": ".",
  "outputDirectory": "dist/dotnetdoc",
  "inputs": [
    {
      "kind": "dotnet-xml-doc",
      "path": "bin/Debug/Your.Assembly.xml",
      "artifactBasePath": "Your.Assembly",
      "title": "Your.Assembly API"
    },
    {
      "kind": "dotnet-csharp-source",
      "path": "src/YourType.cs",
      "artifactBasePath": "YourType.source",
      "title": "YourType Source API"
    },
    {
      "kind": "dotnet-aspnet-surface",
      "path": "src/Web/Default.aspx",
      "applicationRoot": "src/Web",
      "artifactBasePath": "web/Default",
      "title": "Default Page Endpoint"
    },
    {
      "kind": "dotnet-markup-comments",
      "path": "src/Web/Views/Home/Index.cshtml",
      "artifactBasePath": "web/Home.Index.comments",
      "title": "Home View Markup Comments"
    }
  ],
  "options": {
    "writeResultManifest": true,
    "writeSourceRelationArtifact": true
  }
}
```

Then run:

```bash
hia-dotnetdoc --config dotnetdoc.config.json
```

## License

MIT.

## Code source locations

Compiler XML paths are documentation origins. They stay in extraction `member.source`
and HIA `metadata.dotnetdoc.documentationSource`; they are not exposed as code definitions.
For real C# locations, use a configured `dotnet-project` solution/project input or set
`projectPath` on an XML input. The runner reuses its Roslyn extractor and requires a
unique assembly and complete documentation-comment ID match. It does not add duplicate
C# documentation pages and works with `writeSourceRelationArtifact: false`.

Unresolved or ambiguous members have no code locator. Conflicting declarations, missing
references, unavailable .NET tooling and sources outside the workspace are never repaired
by choosing an arbitrary filename. Extraction reads configured source only; it does not
execute the target build, download source, parse Windows/Portable PDBs or grant publication
permission. Existing source preview settings still require explicit publication consent.

中文：XML是文档出处；代码定位来自已配置项目中的唯一真实Roslyn声明。缺失/歧义保持未定位，
不会回退XML或按名称猜文件。需要现有.NET 8 SDK/helper；本轮不实现PDB读取，尤其不能把传统
Windows PDB当作Portable PDB。范围与语言随真实声明输出，所有XML注释/本地化字段保持。

## API property documentation

Producer descriptor properties and `DOTNETDOC_MEMBER_PREFIXES` entries carry
individual English and Simplified Chinese JSDoc descriptions. The prefix table
documents the XML documentation member ID categories used by DotNetDoc.

中文：生产器描述符和.NET成员前缀表逐属性提供中英文原生注释，前缀表说明DotNetDoc使用的XML文档成员标识类别。

## Source location coverage and diagnostics

From version `0.1.12`, proven partial types from one Roslyn compilation select a primary declaration: non-generated source first, then normalized path and starting position. The choice is recorded at `symbol.metadata.dotnetdoc.sourceLocationResolution` (`selectionRule`, `candidateCount`). Duplicate registrations and genuine conflicting identities remain unresolved with a diagnostic.

The source extractor reads declared `Reference` HintPath metadata and existing `ProjectReference` outputs. When resolving XML input, the XML directory supplies the same-build copy-local reference snapshot. All workspace references require real-path containment. A declared .NET Framework version uses the matching locally installed Windows reference pack; if unavailable, the runtime reference fallback emits a warning. No target build, analyzers, assembly execution, automatic target-dependency download or arbitrary DLL-directory scan is performed.

The summary is at **`document.metadata.sourceLocationResolution`**, including `resolved`, `resolvedPartial`, `ambiguous`, `missing` and `referenceDiagnosticCodes`. Every unresolved symbol has `DOTNETDOC_SOURCE_LOCATION_MISSING` or `DOTNETDOC_SOURCE_LOCATION_AMBIGUOUS` in `symbol.diagnostics`, with `data.symbolId`, `data.memberName`, `data.reason` and a bounded detail. Root diagnostics aggregate counts. No unknown root-level `sourceLocationResolution` field is added to HIA documents.

Re-run DotNetDoc extraction and then rebuild the site after upgrading. The existing `@hia-doc/cli@0.1.11` and `@hia-doc/renderer-html@0.1.8` consume these artifacts; this release changes the DotNetDoc packages. Constructors keep canonical `#ctor`/`#cctor` IDs. Overloads still require full parameter identities; unresolved types are never matched by short name or parameter count.

中文：0.1.12按同次编译的真实partial事实选择手写主声明，读已声明引用补完整重载/构造器类型。统计位于metadata层，未定位符号逐项带原因诊断。框架包/引用缺失或真实冲突仍如实报告；所有XML注释、本地化和成员身份保留，需重新抽取再重建。

## Declaration-file API documentation

The ESM declaration entries retain explicit function/constant signatures and canonical field-level English and Simplified Chinese documentation. Public functions document parameters, returns and applicable failures. Readonly descriptors and tuple registries retain their original declared types. These descriptions distinguish configuration reading, migration, static extraction, conversion and host-authorized execution.

Declaration documentation describes the published type surface. Runtime implementation compatibility, source-location precision and execution authority retain their own validation. Rebuild generated API documents from the declaration sources to obtain updated fields and comment coordinates.

中文说明。ESM声明入口的公开值、函数参数/返回与适用异常使用原生中英注释。原签名、只读描述符及登记元组保持，配置读取、显式迁移和实际执行分别说明。重新从原声明生成后可取得完整字段及更新后的注释范围。

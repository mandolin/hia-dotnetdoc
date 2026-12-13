# @hia-doc/dotnet-source-extractor

C# source, ASP.NET endpoint surface and ASP.NET/Razor markup comment extractor
for DotNetDoc.

DotNetDoc 源码抽取器，覆盖 C# 源码、ASP.NET endpoint surface，以及
ASP.NET/Razor 标记层非 XML 注释。

## Tool Runtime

C# extraction requires Node.js 22/24 and a serviced, stable **.NET 10 SDK plus
runtime**. The helper is compiled for `net10.0`. The package includes its own
`global.json`; its SDK selection starts from the extractor package directory,
not the input project's working directory. Keep .NET 10 servicing updates installed.
No .NET 8 runtime is required to run the helper. Static project, endpoint and
markup scans do not invoke it. The input project's target framework remains
metadata and is not rewritten or built by extraction.

C# 抽取工具需 Node.js 22/24 与受支持补丁的稳定 .NET 10 SDK/runtime；
无需 .NET 8 runtime。随包 global.json 从提取包目录选 SDK；不使用输入项目目录的
SDK 规则，不运行其构建。静态项目/端点/标记扫描不启动 helper，旧框架输入保留原样。

C# extraction builds the owned helper once per loaded module instance in an exclusive system-temporary directory.
Concurrent calls share that build promise; other instances and Node processes use separate build/intermediate roots.
Each extraction runs the compiled DLL and reads the requested inputs afresh. Build logs and application JSON use
separate processes. Failed builds are cleaned and can be retried by a later request. Successful outputs are reused
until the Node process exits, with best-effort cleanup. Abnormal termination or OS locks can leave temporary files.
Restart a long-running host after updating the helper package or its SDK policy.

中文。每个已加载模块实例在独占系统临时目录编译一次自有工具，同实例并发共享编译Promise，
其它实例/Node进程使用不同编译与中间产物根。每次抽取执行DLL并重新读取请求输入，编译日志与应用JSON分进程处理。
编译失败清理后允许下个请求重试，成功产物复用到Node退出并尽力清理。异常终止或OS文件占用可能留下临时目录。
更新工具包或SDK策略后，请重启长驻调用进程。

```js
import {
  extractAspNetEndpoints,
  extractDotnetMarkupComments,
  extractDotnetProjectDiscovery,
  extractDotnetSourceFiles
} from "@hia-doc/dotnet-source-extractor";

const artifact = await extractDotnetSourceFiles({
  workspaceRoot: process.cwd(),
  paths: ["src/Example.cs"]
});

const projectSource = await extractDotnetSourceFiles({
  workspaceRoot: process.cwd(),
  projectPath: "src/Example/Example.csproj"
});

const endpoints = await extractAspNetEndpoints({
  workspaceRoot: process.cwd(),
  applicationRoot: "src/Web",
  paths: ["src/Web/Default.aspx", "src/Web/Controllers/BooksController.cs"]
});

const markupComments = await extractDotnetMarkupComments({
  workspaceRoot: process.cwd(),
  paths: ["src/Web/Default.aspx", "src/Web/Views/Home/Index.cshtml"]
});

const projects = await extractDotnetProjectDiscovery({
  workspaceRoot: process.cwd(),
  path: "Example.sln"
});
```

The C# source slice builds a lightweight Roslyn compilation for explicit `.cs`
files or for source files resolved from a `.csproj` `projectPath`. It extracts
documented/public declarations, XML documentation trivia, source ranges and
semantic documentation comment ids without loading an MSBuild workspace. It does
not yet perform inherited docs, package restore or full project-load semantic
analysis.

C# 源码抽取既支持显式 `.cs` 文件，也支持通过 `.csproj` `projectPath`
解析项目源码集合。当前实现不会加载完整 MSBuild workspace，也不会执行 package
restore；它适合作为目标项目文档化的轻量 source probe，后续再扩展完整项目语义。

XML documentation `<lang>` / `<l>` markers and legacy
`div h_type="doc" > para[lang]` blocks are normalized into each member's HIA
field-level `i18n` model. The temporary raw XML trivia used for this normalization
is not retained in the returned artifact.

The project discovery slice reads `.sln` and `.csproj` files without compiling.
It records solution/project structure, target frameworks, package references,
project references and explicit compile items as a `dotnetdoc-project-discovery`
artifact.

项目发现产物使用 `project-relative-owner-resolved` identity policy。每个 project
都包含由安全的工作区相对 `.csproj` path 生成的稳定 identity，并独立记录
resolution、confidence 与 provenance；产物不会保留 workspace absolute path 或
source body，`sourcesContentPolicy` 固定为 `none`。

The ASP.NET endpoint slice is source-scan based. It recognizes Web Forms
`Page`/`Control` directives, controller attribute routing such as `Route` and
`HttpGet`, and Minimal API `MapGet`/`MapPost` calls. It records route metadata,
endpoint names, tags, source-scan authorization hints, response hints and source
ranges without embedding source text.

Minimal API extraction composes literal group prefixes when their receiver and
all parent groups can be identified in the same file. For a dynamic or
unproven receiver or pattern, the extractor omits the endpoint and reports
`DOTNETDOC_ASPNET_MINIMAL_ROUTE_UNRESOLVED` at the call site.

中文：只为可静态证明的分组拼接完整路由。无法证明时保留相对文件、行列和原因，
并省略该端点，避免将局部模板当作完整路由。

The markup comment slice recognizes Web Forms `<%-- --%>`, Razor `@* *@` and
HTML `<!-- -->` comments in `.aspx`, `.ascx`, `.cshtml` and `.razor` files. It
records source ranges, syntax kind, server/client visibility and `<lang>` /
`<l>` locale markers without embedding complete source files.

标记层注释抽取识别 `.aspx`、`.ascx`、`.cshtml`、`.razor` 中的 Web Forms
`<%-- --%>`、Razor `@* *@` 与 HTML `<!-- -->` 注释，记录位置、语法类型与
服务端/客户端可见性，并解析 `<lang>` / `<l>` 语言标记，不嵌入完整源码。

### Project metadata references

`extractDotnetSourceFiles({ workspaceRoot, projectPath, referenceDirectory? })` reads static declared HintPath/ProjectReference metadata. Optional `referenceDirectory` is a workspace-relative same-build copy-local directory, normally supplied by the runner from the XML input's directory. Without that snapshot, multiple existing outputs remain ambiguous. Paths are checked lexically and by real path before reads; target dependencies are neither executed nor automatically downloaded. `source.projectContext.metadataReferenceCount` counts selected local paths; metadata validation failures remain diagnostics. Installed Windows .NET Framework packs are selected only by the declared framework version; other platforms/missing packs report the limitation and retain runtime-reference fallback.

Semantic metadata includes declaration facts for proven partial types and `hasUnresolvedSignatureTypes`; unresolved parameter or conversion types must not establish an exact documentation ID. Duplicate inputs and cross-compilation conflicts remain distinct.

中文：补读显式元数据引用，不运行目标构建。XML旁目录约束同次构建副本，缺失/多配置冲突/越界/坏元数据有诊断；传统框架依赖本机已安装reference pack，不能承诺所有平台同样覆盖率。

## API and migration

See the [API reference](API.md), [migration guide](MIGRATION.md), and bundled ESM declarations for 1.0.0.

中文：API、精确新旧读取和迁移规则随包提供；类型不替代运行时校验或公开权限。

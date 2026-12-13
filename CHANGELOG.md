# 变更日志 / Changelog

## 1.0.1 maintenance candidate

- 修复 ASP.NET Minimal API 的静态嵌套及链式分组路径。无法静态解析的前缀报告诊断，不输出推测端点。
- Composes statically known nested and chained ASP.NET Minimal API routes and reports a diagnostic for unresolved prefixes without inventing endpoints.
- 编译器 XML 和原生 C# 在可证明成员关系时解析显式 `<inheritdoc/>` 摘要，保留本地优先、双语、派生源码位置和供体出处。
- Resolves explicit `<inheritdoc/>` summaries in compiler XML and native C# with verified member relationships, preserving local precedence, both languages, derived source locations and donor provenance.
- 六包精确依赖统一到 1.0.1。配置、领域工件、共享生产者及文档源码映射继续沿既有版本，兼容旧输入。
- Aligns six exact package dependencies at 1.0.1. Configuration, domain artifacts, the shared producer protocol and document source maps retain their existing versions and legacy consumers remain supported.

## Command documentation and bilingual help

- Generate canonical 80/120-column help and standard documentation for both invocation names, preserving explicit alias identity.
- Verify actual parseArgs declarations, original source bytes and seven bundled assets during release checks.
- Resolve the actual npm JavaScript entry for archive checks, supporting separated Node/npm installations.
- 中文。双入口共用描述和执行实现，六开关及XML位置输入、配置覆盖和helper效果完整记录，归档检查兼容Node/npm分离安装。

## Unreleased

- C#多行与块文档注释按Roslyn外壳trivia去除语法标记，保留双语正文及有意写入的字面三斜线。
- Remove Roslyn documentation-comment exterior trivia from multiline and block comments while preserving bilingual content and intentional literal triple slashes.

- 历史配置别名逐项文档化并保留原对象引用及原身份/版本值；历史模块与schema不变。
- Document legacy config aliases individually while retaining original object references and identity/version values; historical modules and schemas are unchanged.

- 补齐输入种类、输出种类和告警分类契约名称的双语文档，不改变运行代码、值或契约身份。
- Document input/output kinds and the warning-classification contract name bilingually without changing runtime code, values or contract identities.

- 将运行器的可选上下文和配置参数改为原生 JSDoc 可解析的逐属性注释，保留双语语义、运行行为及全部契约版本。
- Document optional runner context/config properties using native JSDoc syntax, preserving bilingual semantics, runtime behavior and all contract versions.

- 六包与内部精确依赖协调为1.0.0源码候选，新增各包API/迁移指南和保守ESM类型声明；local-candidate清单与手动发布就绪门禁分离，本条不表示npm已发布。
- Coordinates six 1.0.0 source candidates and permanent internal dependencies, shipping per-package API/migration guides and conservative ESM declarations. A local-candidate inventory is separate from publication readiness; this entry does not report npm publication.

- 配置与七种.NET领域产物协调新增1.0.0，保留原配置schema、精确0.1.0-draft读取与纯显式无损迁移；新配置目录可省略但不接纳null，旧运行默认按旧语义读取。共享producer/result采用1.0.0，文档源码地图维持1.1.0。
- Introduces coordinated 1.0.0 config/domain wires, exact legacy reading and explicit lossless migration. Original config schema/runtime differences remain documented; current omissions retain defaults while null is rejected. Shared producer/result uses 1.0.0; document source maps stay at 1.1.0.
- 16份本地schema随包导出；JSON校验不执行getter/proxy、不加载远端schema，失败/CLI不回显底层私有路径或原始堆栈。新增Ajv闭包已逐官方归档/安装文件字节与宽松许可核对，补齐旧锁缺失来源/SRI，不升级原三依赖版本。
- Ships sixteen local schemas, rejects behavior-bearing/non-JSON migration data and controls public failures without raw paths/stacks. Reviews the permissively licensed Ajv closure and fills missing legacy lock provenance without upgrading the three existing dependencies.
- 修复CRLF/混合换行累计偏移，避免Windows检出后控制器属性丢失、动作漏报；保留原文行列而非归一化源码。
- Fixes accumulated CRLF/mixed-newline offsets that could drop controller attributes and actions after Windows checkout, retaining original source positions instead of normalizing source text.
- 工具环境调整为Node.js22/24；C# Roslyn helper迁移至.NET10，需稳定受支持补丁的SDK/runtime，不再依赖.NET8 runtime。输入项目框架保持原样，旧XML/项目/源码继续按静态边界读取。
- Moves tooling to Node.js 22/24 and the C# Roslyn helper to .NET 10. A serviced stable SDK/runtime is required; the helper no longer depends on a .NET 8 runtime. Input frameworks remain unchanged within existing static-analysis limits.
- 提取包随附global.json，SDK选择与输入目录隔离；CI在Windows2022/Ubuntu24.04和两条Node线执行完整门禁。
- Ships the extractor's SDK selection policy independently of the input directory; CI runs the complete gate on Windows 2022/Ubuntu 24.04 with both Node lines.

## 0.1.12 — 2026-10-26

- 真实partial类型记录主声明选择（非生成优先，再按路径/行）；重复输入与真实冲突保留歧义诊断。
- 只读已声明HintPath/ProjectReference与同次XML构建引用副本；使用已安装目标.NET Framework reference pack补齐完整参数身份，不按简称/参数数猜测，不执行目标构建/程序集或下载依赖。
- 每个未定位成员新增原因诊断；计数稳定保留在`metadata.sourceLocationResolution`，新增partial计数/引用诊断代码，HIA根诊断保持有界。原XML文本/i18n/身份及源码公开授权不变。
- Selects and records primary declarations for proven partial types, resolves full overload/constructor identities using declared read-only metadata, and reports unresolved members individually with bounded root summaries. No target execution, source guessing or implicit publication.

## 0.1.11 — 2026-10-25

- XML文档出处保留在抽取wire和HIA documentationSource元数据，停止将其当成代码definedIn。runner从配置的项目/解决方案或显式源码按程序集与完整成员ID补全唯一C#声明，保留完整范围、注释、i18n与身份，独立于relation文件输出。
- XML documentation origins remain in extraction wire data and HIA documentationSource metadata instead of code definedIn. The runner resolves unique C# declarations by assembly and full documentation ID from configured projects/solutions or explicit sources, retaining ranges, comments, i18n and identity independently of relation-file emission.
- 歧义、缺失源码、不可用工具或越根symlink保留未定位；无文件名猜测、PDB解析、业务构建、网络源码抓取或源码正文默认公开。
- Ambiguity, missing source, unavailable tools and escaping symlinks stay unresolved. No filename guessing, PDB parsing, target builds, network source downloads or implicit source publication.

本文件记录 DotNetDoc 用户可见变化。标记为 Unreleased 的版本尚未发布到 npm registry。

This file records user-visible DotNetDoc changes. Versions marked Unreleased have not been published to the npm registry.

## 0.1.10 — 2026-10-24

- XML与Roslyn成员的HIA符号增加显示用`signature`，保留重载参数类型；Roslyn精确声明包含返回类型、参数名与修饰符。
- runner仅为唯一且文档ID完全一致的XML成员补充Roslyn声明，即使关闭relation文件也生效；模糊/重复匹配不升级精度。
- 纯XML缺少的返回类型、参数名和by-ref修饰信息明确保留未知，不根据自然语言注释或参数注释顺序猜测。
- Adds display signatures to XML/Roslyn HIA symbols. Exact unique source matches enrich XML-derived HIA even without a relation file. XML-only gaps remain explicit; localized comments and member identities are retained.

## 0.1.9 — 2026-08-09

### 变化 / Changes

- 六个公开包统一到 `0.1.9`，并保持所有 `@hia-doc/dotnetdoc-*` 内部依赖使用同一 exact patch line。
- 增加 project-relative project discovery 与 XML documentation → C# declaration source relation metadata。
- relation 分别报告 resolution、confidence 与 provenance，并把稳定 project identity 投影给 HIA document consumer。
- producer、runner、XML 与 Roslyn extraction artifact 报告新的 package version，但既有 `0.1.0-draft` wire contract
  identity 不变。
- 六个包已通过 GitHub Actions OIDC Trusted Publishing 发布，registry SHA-512 integrity、SLSA provenance v1 与
  registry-only producer/consumer smoke 均已验证。

- Aligns all six public packages on `0.1.9` with one exact internal `@hia-doc/dotnetdoc-*` patch line.
- Adds project-relative project discovery and XML-documentation-to-C#-declaration source-relation metadata.
- Reports resolution, confidence, and provenance independently and projects stable project identity to HIA document consumers.
- Updates producer, runner, XML, and Roslyn extraction package versions without changing existing `0.1.0-draft` wire identities.
- Publishes all six packages through GitHub Actions OIDC Trusted Publishing, with registry SHA-512 integrity, SLSA provenance
  v1, and registry-only producer/consumer smoke verified.

### 隐私、兼容性与限制 / Privacy, compatibility, and limits

- 本版本为 additive patch，不删除公开 API；默认保持 `sourcesContentPolicy: none`，不在 relation/discovery artifact 中嵌入
  source body 或绝对 workspace path。
- project-file 解析是轻量、non-executing discovery，不等同于完整 MSBuildWorkspace/restore 语义。
- 目标项目接入、配置与采用不属于本版本发布事实。

- This additive patch removes no public API and keeps `sourcesContentPolicy: none`; relation/discovery artifacts embed neither
  source bodies nor absolute workspace paths.
- Project-file parsing remains lightweight, non-executing discovery rather than full MSBuildWorkspace/restore semantics.
- Target-project integration, configuration, and adoption are separate from this package release.

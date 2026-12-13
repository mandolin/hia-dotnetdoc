# @hia-doc/dotnet-xml-doc-extractor

Parse compiler-generated .NET XML documentation files into
`dotnetdoc-xml-doc-extraction` artifacts.

## Install

```sh
npm install @hia-doc/dotnet-xml-doc-extractor
```

## Usage

```js
import { extractDotnetXmlDocs } from "@hia-doc/dotnet-xml-doc-extractor";

const artifact = extractDotnetXmlDocs(xmlText, {
  path: "bin/Debug/Portal.Components.xml"
});
```

The extractor preserves compiler member ids such as `T:`, `M:`, `P:` and
`F:` and keeps common XML documentation fields including `summary`, `remarks`,
`param`, `returns` and `exception`.

The raw extraction records supported explicit summary-inheritance requests.
Supply the matching project or source to the DotNetDoc runner for a verified
inherited summary in its HIA output. The raw authored summary stays intact.

原始 XML 抽取保留摘要继承请求和作者正文。提供匹配的源码或工程后，由 runner
在 HIA 投影中验证并解析摘要。

It also recognizes locale markers inside those fields:

```xml
<summary>
  <lang>
    <en>Represents a portal navigation menu.</en>
    <zh-CN>表示一个门户导航菜单。</zh-CN>
  </lang>
</summary>
```

`<l>` is accepted as a short inline marker, and legacy
`div h_type="doc" > para[lang]` blocks are accepted as compatible input. The
artifact keeps plain text fields for compatibility and adds `member.i18n.fields`
for HIA field-level localization.

## License

MIT.

XML extraction is pure: member.source records the XML documentation origin, not a C# definition. Use the runner with configured project/source inputs for verified code locations. The extraction contract/version and XML fields are unchanged. 中文：XML抽取仅保留文档出处，不读取PDB或猜代码位置；真实源码定位由runner完成。

## API and migration

See the [API reference](API.md), [migration guide](MIGRATION.md), and bundled ESM declarations for 1.0.0.

中文：API、精确新旧读取和迁移规则随包提供；类型不替代运行时校验或公开权限。

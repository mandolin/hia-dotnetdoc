/**
 * @file 将显式继承请求解析为现有工件中可证明的摘要出处。
 * @lang en Resolves explicitly requested summary inheritance within the authorized input artifact.
 */
import {
  DOTNETDOC_LEGACY_ARTIFACT_VERSION,
  DOTNETDOC_XML_DOC_EXTRACTION_CONTRACT
} from "@hia-doc/dotnetdoc-spec";

const MAX_HOPS = 32;
const WARNING = "DOTNETDOC_SUMMARY_INHERITANCE_UNRESOLVED";

/** @lang zh-CN 仅在当前投影内生成的出处，JSON 输入无法指定此键。 @lang en Projection-local provenance under a key that JSON input cannot supply. */
export const SUMMARY_INHERITANCE_ORIGIN = Symbol("summaryInheritanceOrigin");

/**
 * @lang zh-CN 计算有效摘要及字段语言模型，派生声明、署名和源码范围保持原值。
 * @lang en Projects effective summaries and field locale models without changing derived identity or code ranges.
 * @param {object} artifact <lang><zh-CN>已校验的 XML 或 C# 成员工件；成员范围由调用方授权。</zh-CN><en>Validated XML or C# member artifact, bounded by the caller's authorization.</en></lang>
 * @returns {object} <lang><zh-CN>供 HIA 消费的成员与诊断；不写入原始提取工件。</zh-CN><en>Members and diagnostics for HIA without rewriting the raw extraction artifact.</en></lang>
 */
export function projectInheritedSummaries(artifact) {
  // <lang><zh-CN>旧版工件即使带有同名扩展，也沿原投影读取。</zh-CN><en>Keep the legacy projection even if an older artifact has a similarly named extension.</en></lang>
  if (artifact.contractVersion === DOTNETDOC_LEGACY_ARTIFACT_VERSION
    || !artifact.members.some(member => member.summaryInheritanceRequest)) {
    return { members: artifact.members, diagnostics: artifact.diagnostics ?? [] };
  }
  // <lang><zh-CN>每个文档 ID 保留全部记录，不能以后出现的声明覆盖冲突。</zh-CN><en>Retain all entries for a documentation ID instead of allowing later declarations to hide conflicts.</en></lang>
  const byId = new Map();
  for (const member of artifact.members) {
    const bucket = byId.get(member.memberName) ?? [];
    bucket.push(member);
    byId.set(member.memberName, bucket);
  }
  const diagnostics = [...(artifact.diagnostics ?? [])];
  const members = artifact.members.map(member => {
    if (!member.summaryInheritanceRequest) return member;
    const result = findSummaryOwner(member, byId, artifact);
    if (result.reason) {
      diagnostics.push(inheritanceWarning(member, result.reason));
      return member;
    }
    const donor = result.donor;
    return {
      ...member,
      summary: donor.summary,
      [SUMMARY_INHERITANCE_ORIGIN]: { assemblyName: artifact.assembly.name, memberName: donor.memberName },
      ...projectSummaryLanguage(member, donor, artifact.defaultLocale)
    };
  });
  return { members, diagnostics };
}

/**
 * @lang zh-CN 沿已证一跳关系向上寻找最终摘要，缺证或重复时停下。
 * @lang en Follows proven single-hop links to the originating summary, stopping on missing evidence or cycles.
 * @param {object} initial <lang><zh-CN>显式请求继承的成员。</zh-CN><en>Member explicitly requesting inheritance.</en></lang>
 * @param {Map<string, object[]>} byId <lang><zh-CN>仅含本工件成员的索引。</zh-CN><en>Index restricted to the current artifact.</en></lang>
 * @param {object} artifact <lang><zh-CN>给出程序集及输入类型的已校验工件。</zh-CN><en>Validated artifact declaring its assembly and input kind.</en></lang>
 * @returns {object} <lang><zh-CN>实际摘要归属或固定拒绝原因。</zh-CN><en>Actual summary owner or a fixed refusal reason.</en></lang>
 */
function findSummaryOwner(initial, byId, artifact) {
  const assembly = artifact.assembly?.name;
  const requiresCrefAgreement = artifact.contract === DOTNETDOC_XML_DOC_EXTRACTION_CONTRACT;
  const visited = new Set();
  let member = initial;
  for (let hop = 0; hop <= MAX_HOPS; hop += 1) {
    if (visited.has(member.memberName)) return { reason: "cycle" };
    visited.add(member.memberName);
    const directive = member.summaryInheritanceRequest;
    if (directive?.kind === "unsupported") return { reason: "unsupported" };
    const evidence = member.semantic;
    if (!assembly || evidence?.containingAssembly !== assembly
      || evidence.documentationCommentId !== member.memberName || evidence.hasUnresolvedSignatureTypes === true) {
      return { reason: "unverified" };
    }
    if (!directive) {
      return typeof member.summary === "string" && member.summary.trim()
        ? { donor: member } : { reason: "missing-summary" };
    }
    if (hop === MAX_HOPS) break;
    // <lang><zh-CN>针对 XML 额外比对编译器的 cref；不将所在项目的其它目标当作该输入的请求。</zh-CN><en>Corroborate the compiled XML cref and never substitute a different project-side directive.</en></lang>
    const target = evidence.summaryInheritanceTarget;
    if (directive.kind !== "summary" || !target || target.mode !== directive.mode) return { reason: "unverified" };
    if (target.status !== "resolved") {
      return { reason: ["missing", "ambiguous", "outside-input"].includes(target.status) ? target.status : "unverified" };
    }
    if (requiresCrefAgreement && directive.mode === "cref" && directive.cref !== target.memberName) {
      return { reason: "unverified" };
    }
    const candidates = byId.get(target.memberName) ?? [];
    if (candidates.length !== 1) return { reason: candidates.length > 1 ? "ambiguous" : "outside-input" };
    member = candidates[0];
  }
  return { reason: "depth-limit" };
}

/**
 * @lang zh-CN 只继承摘要语言字段及其原有回退，不拷贝出借方的其它字段。
 * @lang en Inherits only the existing summary locale field and fallbacks, leaving other donor fields outside the projection.
 * @param {object} member <lang><zh-CN>派生成员的本地语言模型。</zh-CN><en>Derived member with its local language model.</en></lang>
 * @param {object} donor <lang><zh-CN>已核准摘要实际归属的成员。</zh-CN><en>Verified owner of the inherited summary.</en></lang>
 * @param {string|undefined} defaultLocale <lang><zh-CN>工件默认语言。</zh-CN><en>Artifact default locale.</en></lang>
 * @returns {object} <lang><zh-CN>有语言字段时的合并结果，否则为空扩展。</zh-CN><en>Merged language model when a summary field exists, or an empty extension.</en></lang>
 */
function projectSummaryLanguage(member, donor, defaultLocale) {
  const summary = donor.i18n?.fields?.summary;
  if (!summary) return {};
  const local = member.i18n;
  const locale = local?.defaultLocale ?? defaultLocale ?? summary.defaultLocale ?? "en";
  return { i18n: {
    enabled: true,
    model: "hia-text-i18n",
    modelVersion: "0.2.0",
    ...local,
    defaultLocale: locale,
    locales: [...new Set([locale, ...(local?.locales ?? []), ...Object.keys(summary.localizedText ?? {})])],
    fields: { ...local?.fields, summary }
  } };
}

/**
 * @lang zh-CN 仅保留相对出处、成员身份和原因；不暴露正文字节或外部目标。
 * @lang en Retains relative provenance, member identity and a reason without disclosing source text or external targets.
 * @param {object} member <lang><zh-CN>触发诊断的本地声明。</zh-CN><en>Local declaration that triggered this diagnostic.</en></lang>
 * @param {string} reason <lang><zh-CN>解析器固定原因。</zh-CN><en>Fixed resolver disposition.</en></lang>
 * @returns {object} <lang><zh-CN>无正文的警告。</zh-CN><en>Warning with no documentation body.</en></lang>
 */
function inheritanceWarning(member, reason) {
  const path = member.source?.path;
  const safePath = typeof path === "string" && path.length > 0
    && !/^(?:[\\/]|[a-z][a-z0-9+.-]*:)/iu.test(path) && !path.split(/[\\/]/u).includes("..");
  return {
    code: WARNING,
    message: "The explicitly requested .NET documentation summary could not be inherited.",
    severity: "warning",
    source: safePath ? { path } : null,
    metadata: { memberName: member.memberName, reason }
  };
}

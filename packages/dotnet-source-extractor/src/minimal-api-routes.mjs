/**
 * @file 在 .NET SDK 无关的静态扫描中识别可证明的 Minimal API 路由。
 * @lang en Finds provable Minimal API route patterns in the SDK-independent source scan.
 */

/** C# 子集词法覆盖注释和不透明字符串，保留其余符号偏移。 @lang en Covers comments and opaque strings in the C# subset, preserving all other token offsets. */
const ROUTE_TOKENS = /\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\r\n]*|#[^\r\n]*|\$*("{3,})[\s\S]*?\1|(?:\$@|@\$|@)"(?:""|[^"])*"|\$?"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|@?[\p{L}_][\p{L}\p{N}_]*|=>|==|!=|<=|>=|\?\?=|\+=|-=|\*=|\/=|\+\+|--|[^\s]/gu;

/** 静态支持的接收器声明形态。 @lang en Supported declaration shapes for static receiver resolution. */
const BINDING_TYPES = new Set(["var", "WebApplication", "WebApplicationBuilder", "RouteGroupBuilder", "IEndpointRouteBuilder"]);

/**
 * 解码一个可证明的普通或逐字路由字符串；插值、计算和未支持的字面量返回空值。
 * @lang en Decodes a provable ordinary or verbatim route string, returning null for computed or unsupported literals.
 * @param {string|undefined} literal <lang><zh-CN>原始词素，包含定界符。</zh-CN><en>Original lexeme including delimiters.</en></lang>
 * @returns {string|null} <lang><zh-CN>静态常量，可为空字符串；未知返回 null。</zh-CN><en>Static constant, which may be empty, or null when unknown.</en></lang>
 */
function staticRouteString(literal) {
  if (!literal || literal.startsWith('"""')) return null;
  if (literal.startsWith('@"')) return literal.slice(2, -1).replaceAll('""', '"');
  if (!literal.startsWith('"')) return null;
  try {
    return JSON.parse(literal);
  } catch {
    return null;
  }
}

/**
 * 建立括号配对与单次赋值索引。同名或可变绑定会被保守拒绝。
 * @lang en Indexes delimiter pairs and single assignments, conservatively rejecting repeated names and writes.
 * @param {string} text <lang><zh-CN>未经换行归一化的 C#。</zh-CN><en>C# text with original newlines.</en></lang>
 * @returns {object} <lang><zh-CN>仅用于本次扫描的词素与绑定。</zh-CN><en>Tokens and bindings scoped to the scan.</en></lang>
 */
function indexRouteSource(text) {
  const tokens = [];
  const bindings = new Map();
  const parentheses = [];
  const scopes = [Infinity];
  // <lang><zh-CN>作用域记录终止词素索引。尚未闭合时维持保守未知，不将局部变量向外扩散。</zh-CN><en>Scopes record their closing token position and prevent a local binding from leaking outward.</en></lang>
  let scope = 0;
  let conditionalDepth = 0;
  for (const match of text.matchAll(ROUTE_TOKENS)) {
    const value = match[0];
    if (value.startsWith("//") || value.startsWith("/*")) continue;
    if (/^#\s*if\b/u.test(value)) conditionalDepth += 1;
    if (/^#\s*endif\b/u.test(value)) conditionalDepth = Math.max(0, conditionalDepth - 1);
    if (value.startsWith("#")) continue;
    const index = tokens.length;
    const token = { value, start: match.index, end: match.index + value.length, scope, conditional: conditionalDepth > 0 };
    tokens.push(token);
    if (value === "(") parentheses.push(index);
    if (value === ")") token.open = parentheses.pop();
    if (value === "{") {
      scopes[index + 1] = index;
      scope = index + 1;
    }
    if (value === "}" && scope !== 0) {
      scopes[scope] = index;
      scope = tokens[scope - 1].scope;
    }
    if (BINDING_TYPES.has(tokens[index - 1]?.value) && /^[\p{L}_@]/u.test(value) && value !== "var") {
      token.declared = true;
    }
    if (/^(?:=|\?\?=|\+=|-=|\*=|\/=|\+\+|--)$/u.test(value)) {
      const name = tokens[index - 1]?.value.replace(/^@/u, "");
      if (!name) continue;
      const declaration = value === "=" && BINDING_TYPES.has(tokens[index - 2]?.value) && !token.conditional;
      bindings.set(name, bindings.has(name) || !declaration ? null : { index, scope: token.scope });
    }
  }
  // <lang><zh-CN>反向记录初始化终点，并让无法溯源的同名声明阻断部分匹配。</zh-CN><en>Record initializer boundaries in reverse and invalidate partial matches shadowed by unproven declarations.</en></lang>
  let semicolon = -1;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token.value === ";") semicolon = index;
    if (token.declared && tokens[index + 1]?.value !== "=") bindings.set(token.value.replace(/^@/u, ""), null);
    if ((token.value === "ref" || token.value === "out") && tokens[index + 1]) {
      bindings.set(tokens[index + 1].value.replace(/^@/u, ""), null);
    }
    const binding = token.value === "=" ? bindings.get(tokens[index - 1]?.value.replace(/^@/u, "")) : null;
    if (binding?.index === index) binding.end = semicolon - 1;
  }
  return { tokens, bindings, scopes };
}

/**
 * 解析一个以指定词素结尾的应用、构建器或分组表达式，限制递归深度与可见声明。
 * @lang en Resolves a bounded application, builder or group expression ending at a token, with visibility and recursion checks.
 * @param {object} source <lang><zh-CN>本次源码的索引。</zh-CN><en>Index for this source file.</en></lang>
 * @param {number} end <lang><zh-CN>表达式的最后一个词素。</zh-CN><en>Index of the expression's final token.</en></lang>
 * @param {number} [depth=0] <lang><zh-CN>当前已追溯的绑定和调用数量。</zh-CN><en>Number of traversed bindings and calls.</en></lang>
 * @returns {object|null} <lang><zh-CN>可证身份及有序前缀，无法证明时返回 null。</zh-CN><en>Proven identity and ordered prefixes, or null when unresolved.</en></lang>
 */
function resolveRouteReceiver(source, end, depth = 0) {
  const { tokens, bindings, scopes } = source;
  const last = tokens[end];
  if (!last || last.conditional || depth >= 64) return null;
  if (last.value !== ")") {
    const binding = bindings.get(last.value.replace(/^@/u, ""));
    if (!binding || tokens[end - 1]?.value === "." || binding.index >= end || end >= scopes[binding.scope]) return null;
    // <lang><zh-CN>要求整个初始化表达式可解析，避免从三元式或其它计算中截取最后一段。</zh-CN><en>Require the entire initializer to resolve instead of taking the tail of a conditional or other computed expression.</en></lang>
    const initializer = resolveRouteReceiver(source, binding.end, depth + 1);
    return initializer?.start === binding.index + 1 ? { ...initializer, start: end } : null;
  }
  // <lang><zh-CN>MapGroup 的接收关系按调用由内向外递归验证；任一环节无法证明就保留未知。</zh-CN><en>Trace chained MapGroup calls back to their receiver; any unproven link leaves the result unresolved.</en></lang>
  const open = last.open;
  const method = tokens[open - 1]?.value;
  if (tokens[open - 2]?.value !== ".") return null;
  const receiver = open - 3;
  if (tokens[receiver]?.value === "WebApplication" && tokens[receiver - 1]?.value !== ".") {
    if (method === "CreateBuilder" || method === "CreateSlimBuilder") return { kind: "builder", prefixes: [], start: receiver };
    if (method === "Create") return { kind: "application", prefixes: [], start: receiver };
  }
  if (method !== "Build" && method !== "MapGroup") return null;
  const parent = resolveRouteReceiver(source, receiver, depth + 1);
  if (method === "Build") {
    return parent?.kind === "builder" && end === open + 1 ? { ...parent, kind: "application" } : null;
  }
  const prefix = end === open + 2 ? staticRouteString(tokens[open + 1]?.value) : null;
  if (!parent || parent.kind === "builder" || prefix === null) return null;
  return { ...parent, kind: "group", prefixes: [...parent.prefixes, prefix] };
}

/**
 * 找出受支持的 Map 方法、可证路由与调用位置；未知模式或接收器以固定原因返回。
 * @lang en Lists supported Map calls, proven routes and source positions, returning fixed reasons for unknown patterns or receivers.
 * @param {string} text <lang><zh-CN>实际输入的 C# 原文本。</zh-CN><en>Original C# input text.</en></lang>
 * @param {Readonly<Record<string, readonly string[]>>} methods <lang><zh-CN>当前支持的路由方法表。</zh-CN><en>Currently supported mapping methods.</en></lang>
 * @returns {Array<object>} <lang><zh-CN>按源码顺序排列，范围为 UTF-16 偏移；不读取项目或运行代码。</zh-CN><en>Source-ordered calls with UTF-16 offsets, without loading a project or executing its code.</en></lang>
 */
export function scanMinimalApiRoutes(text, methods) {
  const source = indexRouteSource(text);
  const { tokens } = source;
  const calls = [];
  for (const [index, token] of tokens.entries()) {
    if (!Object.hasOwn(methods, token.value) || tokens[index - 1]?.value !== "." || tokens[index + 1]?.value !== "(") continue;
    // <lang><zh-CN>逗号必须紧接完整字面量，拒绝把拼接、插值、命名参数或表达式中的字面部分当成实际模板。</zh-CN><en>Require a comma directly after the complete literal, rejecting partial values in computed or named arguments.</en></lang>
    const literal = tokens[index + 3]?.value === "," ? staticRouteString(tokens[index + 2]?.value) : null;
    const receiver = literal === null ? null : resolveRouteReceiver(source, index - 2);
    const proven = receiver && receiver.kind !== "builder" && !token.conditional;
    calls.push({
      method: token.value,
      start: proven ? tokens[receiver.start].start : token.start,
      end: proven ? tokens[index + 2].end : token.end,
      suffix: literal,
      prefixes: proven ? receiver.prefixes : [],
      reason: literal === null ? "route-pattern" : (proven ? null : "receiver-or-group-prefix")
    });
  }
  return calls;
}

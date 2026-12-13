/**
 * @file 在受限工作区静态读取C#/ASP.NET/项目元数据；只运行自有Roslyn helper，保留原文位置，不执行业务构建。
 * @lang en Statically reads C#/ASP.NET/project metadata within a bounded workspace, running only the owned Roslyn helper and retaining original positions without executing business builds.
 */
import { spawn } from "node:child_process";
import { readdir, readFile, mkdtemp, rm } from "node:fs/promises";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { XMLParser } from "fast-xml-parser";

import {
  DOTNETDOC_ASPNET_ENDPOINT_EXTRACTION_CONTRACT,
  DOTNETDOC_ASPNET_ENDPOINT_EXTRACTION_CONTRACT_VERSION,
  DOTNETDOC_CSHARP_SOURCE_EXTRACTION_CONTRACT,
  DOTNETDOC_CSHARP_SOURCE_EXTRACTION_CONTRACT_VERSION,
  DOTNETDOC_MARKUP_COMMENT_EXTRACTION_CONTRACT,
  DOTNETDOC_MARKUP_COMMENT_EXTRACTION_CONTRACT_VERSION,
  DOTNETDOC_PROJECT_DISCOVERY_CONTRACT,
  DOTNETDOC_PROJECT_DISCOVERY_CONTRACT_VERSION,
  DOTNETDOC_PROJECT_IDENTITY_POLICY,
  DOTNETDOC_SOURCES_CONTENT_POLICY
} from "@hia-doc/dotnetdoc-spec";
import { extractDotnetXmlDocs } from "@hia-doc/dotnet-xml-doc-extractor";
import { resolveProjectMetadataReferences } from "./metadata-references.mjs";
import { scanMinimalApiRoutes } from "./minimal-api-routes.mjs";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const helperProjectPath = path.join(packageRoot, "tools", "DotNetDoc.RoslynSourceExtractor", "DotNetDoc.RoslynSourceExtractor.csproj");
/**
 * @lang zh-CN 同一模块实例共享一次自有helper编译，失败时清空以允许后续请求重试；产物目录按实例独占。
 * @lang en Shares one owned-helper build per module instance, clearing failures for later retries and exclusively owning its artifact directory.
 * @type {Promise<string>|undefined}
 */
let helperBuild;
const PRODUCER_NAME = "@hia-doc/dotnet-source-extractor";
/**
 * @lang zh-CN 随发布包版本演进的源码抽取 producer identity；它不改变独立的 extraction contract version。
 * @lang en Source-extraction producer identity that follows the package release while leaving the independent extraction contract version unchanged.
 */
const PRODUCER_VERSION = "1.0.1";
const ASPNET_SURFACE_EXTENSIONS = new Set([".aspx", ".ascx", ".ashx", ".asmx", ".cs"]);
const DOTNET_MARKUP_COMMENT_EXTENSIONS = new Set([".aspx", ".ascx", ".master", ".cshtml", ".razor"]);
const DOTNET_PROJECT_EXTENSIONS = new Set([".csproj", ".sln"]);
const DOTNET_MARKUP_COMMENT_PATTERNS = Object.freeze([
  {
    commentKind: "webforms-server-comment",
    syntax: "<%-- --%>",
    visibility: "server-hidden",
    extensions: new Set([".aspx", ".ascx", ".master"]),
    pattern: /<%--([\s\S]*?)--%>/gu
  },
  {
    commentKind: "razor-comment",
    syntax: "@* *@",
    visibility: "server-hidden",
    extensions: new Set([".cshtml", ".razor"]),
    pattern: /@\*([\s\S]*?)\*@/gu
  },
  {
    commentKind: "html-comment",
    syntax: "<!-- -->",
    visibility: "client-visible",
    extensions: new Set([".aspx", ".ascx", ".master", ".cshtml", ".razor"]),
    pattern: /<!--([\s\S]*?)-->/gu
  }
]);
const CSPROJ_XML_PARSER = new XMLParser({
  allowBooleanAttributes: true,
  attributeNamePrefix: "",
  ignoreAttributes: false,
  ignoreDeclaration: true,
  parseTagValue: false,
  preserveOrder: false,
  processEntities: true,
  textNodeName: "#text",
  trimValues: true
});
const HTTP_ATTRIBUTE_METHODS = Object.freeze({
  HttpGet: ["GET"],
  HttpPost: ["POST"],
  HttpPut: ["PUT"],
  HttpDelete: ["DELETE"],
  HttpPatch: ["PATCH"],
  HttpHead: ["HEAD"],
  HttpOptions: ["OPTIONS"]
});
const MINIMAL_API_METHODS = Object.freeze({
  MapGet: ["GET"],
  MapPost: ["POST"],
  MapPut: ["PUT"],
  MapDelete: ["DELETE"],
  MapPatch: ["PATCH"]
});

/**
 * Extract documented/public C# declarations with Roslyn syntax APIs.
 *
 * @param {object} request <lang><en>C# source extraction request.</en><zh-CN>C# 源码抽取请求。</zh-CN></lang>
 * @param {string} request.workspaceRoot <lang><en>Absolute or cwd-relative workspace root.</en><zh-CN>绝对或相对当前目录的工作区根目录。</zh-CN></lang>
 * @param {string[]} request.paths <lang><en>Safe workspace-relative `.cs` file paths.</en><zh-CN>安全的工作区相对 `.cs` 文件路径。</zh-CN></lang>
 * @param {string} [request.projectPath] <lang><zh-CN>静态项目上下文；读取已声明元数据，不执行目标构建。</zh-CN><en>Static project context; reads declared metadata without executing the target build.</en></lang>
 * @param {string} [request.referenceDirectory] <lang><zh-CN>同次XML构建旁的引用副本目录，必须在工作区内；未指定时要求输出唯一。</zh-CN><en>Workspace-contained copy-local reference directory adjacent to the same XML build; otherwise outputs must be unique.</en></lang>
 * @returns {Promise<object>} <lang><en>`dotnetdoc-csharp-source-extraction` artifact.</en><zh-CN>`dotnetdoc-csharp-source-extraction` 产物。</zh-CN></lang>
 * @throws {Error} <lang><en>When the Roslyn helper fails or returns an invalid artifact.</en><zh-CN>当 Roslyn helper 失败或返回无效产物时抛出。</zh-CN></lang>
 * @lang zh-CN 使用 Roslyn 语法 API 抽取 C# 源码文档化信息。
 */
export async function extractDotnetSourceFiles(request) {
  const normalized = normalizeRequest(request);
  const projectContext = normalized.projectPath
    ? await loadProjectSourceContext(normalized.workspaceRoot, normalized.projectPath, normalized.referenceDirectory)
    : null;
  const sourcePaths = uniqueStrings([...(normalized.paths ?? []), ...(projectContext?.paths ?? [])]);
  if (sourcePaths.length === 0) {
    throw new TypeError("DotNet source extraction request must resolve at least one C# source path.");
  }

  const artifact = await runRoslynHelper({
    ...normalized,
    paths: sourcePaths,
    assemblyName: projectContext?.project.assemblyName ?? projectContext?.project.name ?? null,
    metadataReferencePaths: projectContext?.metadataReferences.paths ?? [],
    targetFrameworkVersion: projectContext?.metadataReferences.targetFrameworkVersion
  });
  assertSourceArtifact(artifact);
  if (projectContext) {
    artifact.source = {
      ...artifact.source,
      projectPath: projectContext.project.path,
      projectContext: {
        kind: projectContext.kind,
        sourcePathCount: projectContext.paths.length,
        projectIdentity: projectContext.project.identity,
        assemblyName: projectContext.project.assemblyName,
        rootNamespace: projectContext.project.rootNamespace,
        targetFrameworks: projectContext.project.targetFrameworks,
        metadataReferenceCount: projectContext.metadataReferences.paths.length
      }
    };
    artifact.diagnostics = [...(artifact.diagnostics ?? []), ...(projectContext.project.diagnostics ?? []), ...projectContext.metadataReferences.diagnostics];
  }
  hydrateSourceDocumentationI18n(artifact);
  return artifact;
}

/**
 * Extract ASP.NET route and Web Forms surface endpoints from source files.
 *
 * @param {object} request <lang><en>ASP.NET endpoint extraction request.</en><zh-CN>ASP.NET endpoint 抽取请求。</zh-CN></lang>
 * @param {string} request.workspaceRoot <lang><en>Absolute or cwd-relative workspace root.</en><zh-CN>绝对或相对当前目录的工作区根目录。</zh-CN></lang>
 * @param {string[]} request.paths <lang><en>Workspace-relative ASP.NET markup or C# files.</en><zh-CN>工作区相对 ASP.NET 标记或 C# 文件。</zh-CN></lang>
 * @param {string} [request.applicationRoot] <lang><en>Optional workspace-relative application root used to derive Web Forms app-relative paths.</en><zh-CN>可选工作区相对应用根目录，用于推导 Web Forms 应用相对路径。</zh-CN></lang>
 * @returns {Promise<object>} <lang><en>`dotnetdoc-aspnet-endpoint-extraction` artifact.</en><zh-CN>`dotnetdoc-aspnet-endpoint-extraction` 产物。</zh-CN></lang>
 * @lang zh-CN 抽取 ASP.NET 路由与 Web Forms surface endpoint。
 */
export async function extractAspNetEndpoints(request) {
  const normalized = normalizeAspNetEndpointRequest(request);
  const endpoints = [];
  const diagnostics = [];
  for (const relativePath of normalized.paths) {
    const text = await readFile(path.join(normalized.workspaceRoot, relativePath), "utf8");
    const extension = path.extname(relativePath).toLowerCase();
    const extracted = extension === ".cs"
      ? extractCSharpAspNetEndpoints(text, relativePath)
      : await extractWebFormsSurface(text, relativePath, normalized);
    endpoints.push(...extracted.endpoints);
    diagnostics.push(...extracted.diagnostics);
  }

  return {
    contract: DOTNETDOC_ASPNET_ENDPOINT_EXTRACTION_CONTRACT,
    contractVersion: DOTNETDOC_ASPNET_ENDPOINT_EXTRACTION_CONTRACT_VERSION,
    producer: {
      name: PRODUCER_NAME,
      version: PRODUCER_VERSION,
      engine: "source-scan",
      engineVersion: "0.1.0"
    },
    source: {
      kind: "aspnet-surface",
      applicationRoot: normalized.applicationRoot,
      files: normalized.paths.map((filePath) => ({
        path: filePath,
        language: languageForPath(filePath)
      }))
    },
    summary: {
      endpointCount: endpoints.length,
      routableEndpointCount: endpoints.filter((endpoint) => endpoint.routable).length,
      webFormsSurfaceCount: endpoints.filter((endpoint) => endpoint.framework === "aspnet-webforms").length,
      aspNetCoreSurfaceCount: endpoints.filter((endpoint) => endpoint.framework === "aspnet-core").length
    },
    endpoints,
    diagnostics
  };
}

/**
 * Extract non-XML documentation comments from ASP.NET markup and Razor files.
 *
 * @param {object} request <lang><en>Markup comment extraction request.</en><zh-CN>标记层注释抽取请求。</zh-CN></lang>
 * @param {string} request.workspaceRoot <lang><en>Absolute or cwd-relative workspace root.</en><zh-CN>绝对或相对当前目录的工作区根目录。</zh-CN></lang>
 * @param {string[]} request.paths <lang><en>Workspace-relative `.aspx`, `.ascx`, `.cshtml` or `.razor` paths.</en><zh-CN>工作区相对 `.aspx`、`.ascx`、`.cshtml` 或 `.razor` 路径。</zh-CN></lang>
 * @returns {Promise<object>} <lang><en>`dotnetdoc-markup-comment-extraction` artifact.</en><zh-CN>`dotnetdoc-markup-comment-extraction` 产物。</zh-CN></lang>
 * @lang zh-CN 抽取 ASP.NET 与 Razor 标记文件中的非 XML 文档化注释。
 */
export async function extractDotnetMarkupComments(request) {
  const normalized = normalizeMarkupCommentRequest(request);
  const comments = [];
  const diagnostics = [];

  for (const relativePath of normalized.paths) {
    const text = await readFile(path.join(normalized.workspaceRoot, relativePath), "utf8");
    const extracted = extractMarkupCommentsFromText(text, relativePath);
    comments.push(...extracted.comments);
    diagnostics.push(...extracted.diagnostics);
  }
  const locales = uniqueStrings(comments.flatMap((comment) => comment.i18n?.locales ?? []));

  return {
    contract: DOTNETDOC_MARKUP_COMMENT_EXTRACTION_CONTRACT,
    contractVersion: DOTNETDOC_MARKUP_COMMENT_EXTRACTION_CONTRACT_VERSION,
    producer: {
      name: PRODUCER_NAME,
      version: PRODUCER_VERSION,
      engine: "markup-comment-scan",
      engineVersion: "0.1.0"
    },
    source: {
      kind: "dotnet-markup-comments",
      files: normalized.paths.map((filePath) => ({
        path: filePath,
        language: languageForPath(filePath)
      }))
    },
    defaultLocale: locales.includes("en") ? "en" : locales[0] ?? "en",
    locales: locales.length > 0 ? locales : ["en"],
    summary: {
      inputCount: normalized.paths.length,
      commentCount: comments.length,
      webFormsServerCommentCount: comments.filter((comment) => comment.commentKind === "webforms-server-comment").length,
      razorCommentCount: comments.filter((comment) => comment.commentKind === "razor-comment").length,
      htmlCommentCount: comments.filter((comment) => comment.commentKind === "html-comment").length,
      serverHiddenCommentCount: comments.filter((comment) => comment.visibility === "server-hidden").length,
      clientVisibleCommentCount: comments.filter((comment) => comment.visibility === "client-visible").length
    },
    privacy: {
      sourcesContentPolicy: "none",
      sourcePreviewPolicy: "none",
      embedsSourcesContent: false
    },
    comments,
    diagnostics
  };
}

/**
 * Discover .NET solution and project structure without compiling the workspace.
 *
 * @param {object} request <lang><en>.NET project discovery request.</en><zh-CN>.NET project 发现请求。</zh-CN></lang>
 * @param {string} request.workspaceRoot <lang><en>Absolute or cwd-relative workspace root.</en><zh-CN>绝对或相对当前目录的工作区根目录。</zh-CN></lang>
 * @param {string|string[]} [request.path] <lang><en>Workspace-relative `.sln` or `.csproj` path.</en><zh-CN>工作区相对 `.sln` 或 `.csproj` 路径。</zh-CN></lang>
 * @param {string[]} [request.paths] <lang><en>Workspace-relative `.sln` or `.csproj` paths.</en><zh-CN>工作区相对 `.sln` 或 `.csproj` 路径列表。</zh-CN></lang>
 * @returns {Promise<object>} <lang><en>`dotnetdoc-project-discovery` artifact.</en><zh-CN>`dotnetdoc-project-discovery` 产物。</zh-CN></lang>
 * @lang zh-CN 在不编译工作区的情况下发现 .NET solution 与 project 结构。
 */
export async function extractDotnetProjectDiscovery(request) {
  const normalized = normalizeProjectDiscoveryRequest(request);
  const diagnostics = [];
  const solutions = [];
  const projectsByPath = new Map();

  for (const relativePath of normalized.paths) {
    const absolutePath = path.join(normalized.workspaceRoot, relativePath);
    const text = await readFile(absolutePath, "utf8");
    const extension = path.extname(relativePath).toLowerCase();
    if (extension === ".sln") {
      const solution = parseSolutionFile(text, relativePath);
      solutions.push(solution);
      for (const solutionProject of solution.projects) {
        if (path.extname(solutionProject.path).toLowerCase() !== ".csproj") {
          diagnostics.push(diagnostic(
            "DOTNETDOC_PROJECT_DISCOVERY_UNSUPPORTED_SOLUTION_PROJECT",
            "Solution project is not a C# project and was kept as solution metadata only.",
            "info",
            solutionProject.path,
            { solutionPath: relativePath, projectTypeGuid: solutionProject.projectTypeGuid }
          ));
          continue;
        }
        try {
          const projectPath = normalizePathFromBase(relativePath, solutionProject.path, "solution project path");
          const projectText = await readFile(path.join(normalized.workspaceRoot, projectPath), "utf8");
          const project = parseProjectFile(projectText, projectPath, { solutionPath: relativePath });
          projectsByPath.set(project.path, project);
        } catch (error) {
          diagnostics.push(diagnostic(
            "DOTNETDOC_PROJECT_DISCOVERY_SOLUTION_PROJECT_UNREADABLE",
            "Solution referenced a project file that could not be read.",
            "warning",
            solutionProject.path,
            { solutionPath: relativePath, cause: error instanceof Error ? error.message : String(error) }
          ));
        }
      }
      continue;
    }

    const project = parseProjectFile(text, relativePath, {});
    projectsByPath.set(project.path, project);
  }

  const projects = [...projectsByPath.values()].sort((left, right) => left.path.localeCompare(right.path));
  const artifactDiagnostics = [...diagnostics, ...projects.flatMap((project) => project.diagnostics ?? [])];

  return {
    contract: DOTNETDOC_PROJECT_DISCOVERY_CONTRACT,
    contractVersion: DOTNETDOC_PROJECT_DISCOVERY_CONTRACT_VERSION,
    producer: {
      name: PRODUCER_NAME,
      version: PRODUCER_VERSION,
      engine: "project-file-scan",
      engineVersion: "0.1.0"
    },
    source: {
      kind: normalized.paths.length === 1 ? sourceKindForProjectPath(normalized.paths[0]) : "dotnet-project-set",
      files: normalized.paths.map((filePath) => ({
        path: filePath,
        language: path.extname(filePath).toLowerCase() === ".sln" ? "sln" : "xml"
      }))
    },
    identityPolicy: {
      policy: DOTNETDOC_PROJECT_IDENTITY_POLICY,
      scope: "workspace",
      pathKind: "project-relative",
      absolutePathInIdentity: false,
      displayLabelInIdentity: false,
      localeInIdentity: false
    },
    privacy: {
      sourcesContentPolicy: DOTNETDOC_SOURCES_CONTENT_POLICY,
      sourcePreviewPolicy: "none",
      embedsSourcesContent: false
    },
    summary: {
      inputCount: normalized.paths.length,
      solutionCount: solutions.length,
      projectCount: projects.length,
      csharpProjectCount: projects.filter((project) => path.extname(project.path).toLowerCase() === ".csproj").length,
      targetFrameworkCount: new Set(projects.flatMap((project) => project.targetFrameworks)).size,
      packageReferenceCount: projects.reduce((count, project) => count + project.packageReferences.length, 0),
      projectReferenceCount: projects.reduce((count, project) => count + project.projectReferences.length, 0),
      compileItemCount: projects.reduce((count, project) => count + project.compileItems.length, 0),
      diagnosticCount: artifactDiagnostics.length
    },
    solutions,
    projects,
    diagnostics: artifactDiagnostics
  };
}

function normalizeRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("DotNet source extraction request must be an object.");
  }
  const workspaceRoot = path.resolve(String(request.workspaceRoot ?? process.cwd()));
  const rawPaths = request.paths ?? [];
  if (!Array.isArray(rawPaths)) {
    throw new TypeError("DotNet source extraction paths must be an array when provided.");
  }
  const projectPath = request.projectPath == null
    ? null
    : normalizeDotnetProjectPath(request.projectPath, "projectPath");
  if (projectPath && !projectPath.endsWith(".csproj")) {
    throw new TypeError("projectPath must reference a .csproj file.");
  }
  if (rawPaths.length === 0 && !projectPath) {
    throw new TypeError("DotNet source extraction request must contain at least one path or projectPath.");
  }
  return {
    workspaceRoot,
    paths: rawPaths.map((value, index) => normalizeSafeRelativePath(value, `paths[${index}]`)),
    projectPath,
    referenceDirectory: request.referenceDirectory === undefined ? undefined : normalizeSafeDirectoryPath(request.referenceDirectory, "referenceDirectory")
  };
}

async function loadProjectSourceContext(workspaceRoot, projectPath, referenceDirectory) {
  const projectText = await readFile(path.join(workspaceRoot, projectPath), "utf8");
  const project = parseProjectFile(projectText, projectPath, {});
  const compileIncludes = project.compileItems
    .map((item) => item.include)
    .filter((include) => typeof include === "string" && include.trim().length > 0)
    .map((include) => normalizePathFromBase(projectPath, include, "project compile item"))
    .filter((include) => include.endsWith(".cs"));
  const compileRemoves = new Set(project.compileItems
    .map((item) => item.remove)
    .filter((remove) => typeof remove === "string" && remove.trim().length > 0)
    .map((remove) => normalizePathFromBase(projectPath, remove, "project compile remove")));

  const paths = compileIncludes.length > 0
    ? compileIncludes
    : project.usesSdkDefaultCompileItems
      ? await listProjectDefaultSourceFiles(workspaceRoot, projectPath, compileRemoves)
      : [];

  return {
    kind: compileIncludes.length > 0 ? "csproj-explicit-compile-items" : "csproj-sdk-default-compile-items",
    project,
    paths: uniqueStrings(paths.filter((sourcePath) => !compileRemoves.has(sourcePath))),
    metadataReferences: await resolveProjectMetadataReferences({workspaceRoot,projectPath,referenceDirectory})
  };
}

async function listProjectDefaultSourceFiles(workspaceRoot, projectPath, compileRemoves) {
  const projectDirectory = path.posix.dirname(projectPath);
  const rootDirectory = path.join(workspaceRoot, projectDirectory);
  const sourcePaths = [];

  async function visit(absoluteDirectory, relativeDirectory) {
    let entries;
    try {
      entries = await readdir(absoluteDirectory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === "ENOENT") {
        return;
      }
      throw error;
    }

    for (const entry of entries) {
      if (entry.isDirectory() && (entry.name === "bin" || entry.name === "obj")) {
        continue;
      }
      const relativePath = relativeDirectory === "." ? entry.name : `${relativeDirectory}/${entry.name}`;
      const workspaceRelativePath = projectDirectory === "." ? relativePath : `${projectDirectory}/${relativePath}`;
      const absolutePath = path.join(absoluteDirectory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolutePath, relativePath);
      } else if (entry.isFile() && entry.name.endsWith(".cs") && !compileRemoves.has(workspaceRelativePath)) {
        sourcePaths.push(workspaceRelativePath);
      }
    }
  }

  await visit(rootDirectory, ".");
  return sourcePaths.sort(compareStableText);
}

function normalizeAspNetEndpointRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("ASP.NET endpoint extraction request must be an object.");
  }
  const workspaceRoot = path.resolve(String(request.workspaceRoot ?? process.cwd()));
  if (!Array.isArray(request.paths) || request.paths.length === 0) {
    throw new TypeError("ASP.NET endpoint extraction request must contain at least one path.");
  }
  return {
    workspaceRoot,
    applicationRoot: request.applicationRoot === undefined
      ? "."
      : normalizeSafeDirectoryPath(request.applicationRoot, "applicationRoot"),
    paths: request.paths.map((value, index) => normalizeAspNetSurfacePath(value, `paths[${index}]`))
  };
}

function normalizeMarkupCommentRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError("DotNet markup comment extraction request must be an object.");
  }
  const workspaceRoot = path.resolve(String(request.workspaceRoot ?? process.cwd()));
  if (!Array.isArray(request.paths) || request.paths.length === 0) {
    throw new TypeError("DotNet markup comment extraction request must contain at least one path.");
  }
  return {
    workspaceRoot,
    paths: request.paths.map((value, index) => normalizeMarkupCommentPath(value, `paths[${index}]`))
  };
}

function normalizeProjectDiscoveryRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new TypeError(".NET project discovery request must be an object.");
  }
  const workspaceRoot = path.resolve(String(request.workspaceRoot ?? process.cwd()));
  const rawPaths = request.paths ?? request.path;
  const paths = Array.isArray(rawPaths) ? rawPaths : [rawPaths];
  if (paths.length === 0 || paths.some((value) => value === undefined || value === null)) {
    throw new TypeError(".NET project discovery request must contain at least one path.");
  }
  return {
    workspaceRoot,
    paths: paths.map((value, index) => normalizeDotnetProjectPath(value, `paths[${index}]`))
  };
}

/**
 * @lang zh-CN 等待独占目录中的编译完成，再运行只输出JSON的helper；各调用继续独立读取请求源码。
 * @lang en Awaits a build in an exclusive directory before running the JSON-only helper; each call independently reads its requested sources.
 * @param {object} request <lang><zh-CN>已规范化的源码路径与程序集/引用上下文。</zh-CN><en>Normalized source paths and assembly/reference context.</en></lang>
 * @returns {Promise<object>} <lang><zh-CN>严格解析的helper JSON结果。</zh-CN><en>Strictly parsed helper JSON result.</en></lang>
 * @throws {Error} <lang><zh-CN>编译、启动、执行或JSON解析失败；低层细节仅供受信本地调用者。</zh-CN><en>Build, spawn, execution or JSON failures; lower-level details are for trusted local callers.</en></lang>
 */
async function runRoslynHelper(request) {
  // <lang><zh-CN>缓存编译Promise而非仅缓存结果，首次并发调用也只写一次产物。</zh-CN><en>Cache the build promise itself so concurrent first calls write artifacts only once.</en></lang>
  helperBuild ??= buildRoslynHelper().catch((error) => {
    helperBuild = undefined;
    throw error;
  });
  // <lang><zh-CN>每个Node模块实例有独立DLL路径，跨进程执行与编译不会争写旧bin/obj。</zh-CN><en>Each Node module instance owns its DLL path, avoiding cross-process contention on shared bin/obj.</en></lang>
  const helperPath = await helperBuild;
  // <lang><zh-CN>只将应用进程的stdout作为协议正文，编译输出始终属于独立阶段。</zh-CN><en>Only application stdout is protocol data; compiler output belongs to a separate stage.</en></lang>
  const stdout = await runDotnetProcess([
    helperPath,
    "--workspace-root", request.workspaceRoot,
    ...(request.assemblyName ? ["--assembly-name", request.assemblyName] : []),
    ...(request.targetFrameworkVersion ? ["--framework-version", request.targetFrameworkVersion] : []),
    ...(request.metadataReferencePaths ?? []).flatMap(reference => ["--reference", reference]),
    ...request.paths
  ], "Roslyn source extractor");
  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`Roslyn source extractor returned invalid JSON.\n${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * @lang zh-CN 在系统临时目录编译自有工具，保留包目录SDK选择；失败立即清理，成功在进程退出时尽力清理。
 * @lang en Builds the owned tool in a system temporary directory with package-local SDK selection, cleaning failures immediately and successful outputs best-effort at process exit.
 * @returns {Promise<string>} <lang><zh-CN>该模块实例独占的可执行DLL路径。</zh-CN><en>Executable DLL path exclusively owned by this module instance.</en></lang>
 * @throws {Error} <lang><zh-CN>临时目录创建或编译失败。</zh-CN><en>Temporary directory creation or build failure.</en></lang>
 */
async function buildRoslynHelper() {
  // <lang><zh-CN>仅清理mkdtemp实际返回的自有根，不接受外部路径作为递归删除目标。</zh-CN><en>Cleanup owns only the root returned by mkdtemp and accepts no external recursive-deletion target.</en></lang>
  const root = await mkdtemp(path.join(tmpdir(), "hia-dotnetdoc-helper-"));
  // <lang><zh-CN>应用输出和MSBuild中间产物共同位于独占根，依赖文件随DLL保留至当前进程退出。</zh-CN><en>Application output and MSBuild intermediates share the exclusive root, retaining dependencies beside the DLL until process exit.</en></lang>
  const output = path.join(root, "run");
  try {
    await runDotnetProcess([
      "build", helperProjectPath,
      "--artifacts-path", path.join(root, "artifacts"),
      "--output", output,
      "--nologo", "--verbosity", "quiet"
    ], "Roslyn helper build");
    // <lang><zh-CN>退出清理不能覆盖业务退出码；OS文件占用或非正常终止可能留下临时目录。</zh-CN><en>Exit cleanup must preserve the host exit code; OS locks or abnormal termination may leave temporary files.</en></lang>
    process.once("exit", () => {
      try { rmSync(root, { recursive: true, force: true }); } catch { /* <lang><zh-CN>退出时保留宿主结果。</zh-CN><en>Preserve the host outcome during exit.</en></lang> */ }
    });
    return path.join(output, "DotNetDoc.RoslynSourceExtractor.dll");
  } catch (error) {
    // <lang><zh-CN>清理失败不遮蔽原始编译/启动错误，缓存Promise由调用方重置。</zh-CN><en>Cleanup failures do not mask build/spawn errors; the caller resets the cached promise.</en></lang>
    await rm(root, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

/**
 * @lang zh-CN 运行一个自有dotnet阶段并收集独立stdout/stderr，任何非零退出都拒绝。
 * @lang en Runs one owned dotnet stage with separate stdout/stderr capture, rejecting every nonzero exit.
 * @param {string[]} args <lang><zh-CN>显式编译或应用参数，无shell插值。</zh-CN><en>Explicit build or application arguments without shell interpolation.</en></lang>
 * @param {string} label <lang><zh-CN>固定阶段名，用于受信本地错误诊断。</zh-CN><en>Fixed stage name for trusted local error diagnostics.</en></lang>
 * @returns {Promise<string>} <lang><zh-CN>该阶段完整stdout。</zh-CN><en>Complete stdout for that stage.</en></lang>
 */
function runDotnetProcess(args, label) {
  return new Promise((resolve, reject) => {
    // <lang><zh-CN>包目录决定global.json，不采用输入项目的SDK规则，后台窗口保持隐藏。</zh-CN><en>The package directory selects global.json independently of input-project SDK rules and keeps background windows hidden.</en></lang>
    const child = spawn("dotnet", args, {
      cwd: packageRoot,
      windowsHide: true
    });

    // <lang><zh-CN>stdout为阶段数据，stderr为低层诊断；公共runner继续执行既有错误脱敏。</zh-CN><en>stdout carries stage data and stderr lower-level diagnostics; the public runner retains its existing sanitization.</en></lang>
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`${label} failed with exit code ${code}.\n${stderr.trim()}\n${stdout.trim()}`));
        return;
      }
      resolve(stdout);
    });
  });
}

function assertSourceArtifact(artifact) {
  if (artifact?.contract !== DOTNETDOC_CSHARP_SOURCE_EXTRACTION_CONTRACT) {
    throw new Error(`Expected ${DOTNETDOC_CSHARP_SOURCE_EXTRACTION_CONTRACT} artifact.`);
  }
  if (artifact.contractVersion !== DOTNETDOC_CSHARP_SOURCE_EXTRACTION_CONTRACT_VERSION) {
    throw new Error(`Expected source extraction contract version ${DOTNETDOC_CSHARP_SOURCE_EXTRACTION_CONTRACT_VERSION}.`);
  }
  if (!Array.isArray(artifact.members)) {
    throw new Error("DotNet source extraction artifact must contain members array.");
  }
}

function hydrateSourceDocumentationI18n(artifact) {
  const membersWithXml = artifact.members.filter((member) => typeof member.documentationXml === "string" && member.documentationXml.trim().length > 0);
  if (membersWithXml.length === 0) {
    return;
  }

  try {
    const xmlText = `<doc><members>${membersWithXml.map((member) => `<member name="${escapeXmlAttribute(member.memberName)}">${member.documentationXml}</member>`).join("")}</members></doc>`;
    const xmlArtifact = extractDotnetXmlDocs(xmlText, {
      path: "csharp-source-documentation.xml",
      defaultLocale: artifact.defaultLocale || "en"
    });
    // <lang><zh-CN>按原声明位置处理注释，避免同 ID 的不同 partial 片段互相覆盖。</zh-CN><en>Associate documentation by declaration order so partial declarations sharing an ID cannot overwrite one another.</en></lang>
    const parsedMembers = new Map(membersWithXml.map((member, index) => [member, xmlArtifact.members[index]]));
    for (const member of artifact.members) {
      const parsed = parsedMembers.get(member);
      delete member.documentationXml;
      if (!parsed || parsed.memberName !== member.memberName) {
        continue;
      }
      if (parsed.summaryInheritanceRequest) member.summaryInheritanceRequest = parsed.summaryInheritanceRequest;
      member.summary = parsed.summary || member.summary;
      member.remarks = parsed.remarks || member.remarks;
      member.parameters = parsed.parameters.length > 0 ? parsed.parameters : member.parameters;
      member.typeParameters = parsed.typeParameters.length > 0 ? parsed.typeParameters : member.typeParameters;
      member.returns = parsed.returns || member.returns;
      member.exceptions = parsed.exceptions.length > 0 ? parsed.exceptions : member.exceptions;
      if (parsed.i18n) {
        member.i18n = parsed.i18n;
      }
    }
    artifact.defaultLocale = xmlArtifact.defaultLocale;
    artifact.locales = uniqueStrings([...(artifact.locales ?? []), ...(xmlArtifact.locales ?? [])]);
    artifact.diagnostics = [...(artifact.diagnostics ?? []), ...(xmlArtifact.diagnostics ?? [])];
  } catch (error) {
    for (const member of artifact.members) {
      delete member.documentationXml;
    }
    artifact.diagnostics = [
      ...(artifact.diagnostics ?? []),
      diagnostic(
        "DOTNETDOC_SOURCE_I18N_XML_PARSE_FAILED",
        "Roslyn source XML documentation locale markers could not be parsed.",
        "warning",
        artifact.source?.files?.[0]?.path ?? null,
        { cause: error instanceof Error ? error.message : String(error) }
      )
    ];
  }
}

function parseSolutionFile(text, relativePath) {
  const projects = [];
  const projectPattern = /^Project\("(?<projectTypeGuid>[^"]+)"\)\s*=\s*"(?<name>[^"]+)",\s*"(?<projectPath>[^"]+)",\s*"(?<projectGuid>[^"]+)"/gimu;
  for (const match of text.matchAll(projectPattern)) {
    const rawProjectPath = match.groups.projectPath.replaceAll("\\", "/");
    projects.push({
      id: `dotnet-solution-project:${safeArtifactId(`${relativePath}:${rawProjectPath}`)}`,
      name: match.groups.name,
      path: rawProjectPath,
      projectGuid: match.groups.projectGuid,
      projectTypeGuid: match.groups.projectTypeGuid,
      kind: path.extname(rawProjectPath).toLowerCase() === ".csproj" ? "csharp-project" : "solution-item"
    });
  }

  return {
    id: `dotnet-solution:${safeArtifactId(relativePath)}`,
    path: relativePath,
    name: path.basename(relativePath, path.extname(relativePath)),
    format: "sln",
    projectCount: projects.length,
    projects
  };
}

function parseProjectFile(text, relativePath, context) {
  const diagnostics = [];
  const parsed = CSPROJ_XML_PARSER.parse(text);
  const root = parsed?.Project;
  if (!root || typeof root !== "object") {
    diagnostics.push(diagnostic(
      "DOTNETDOC_PROJECT_DISCOVERY_PROJECT_ROOT_MISSING",
      "Project file does not contain a Project root element.",
      "error",
      relativePath
    ));
  }

  const propertyGroups = collectPropertyGroups(root);
  const packageReferences = collectItemReferences(root, "PackageReference").map((item) => ({
    include: item.include,
    version: item.version,
    privateAssets: item.privateAssets,
    includeAssets: item.includeAssets,
    excludeAssets: item.excludeAssets,
    condition: item.condition
  }));
  const projectReferences = collectItemReferences(root, "ProjectReference").map((item) => ({
    include: item.include,
    path: item.include ? normalizeReferencePath(relativePath, item.include) : null,
    condition: item.condition
  }));
  const compileItems = collectItemReferences(root, "Compile").map((item) => ({
    include: item.include,
    update: item.update,
    remove: item.remove,
    condition: item.condition
  }));

  const targetFrameworks = uniqueStrings([
    ...propertyGroups.flatMap((group) => splitTargetFrameworks(group.properties.TargetFrameworks)),
    ...propertyGroups.flatMap((group) => splitTargetFrameworks(group.properties.TargetFramework))
  ]);
  const outputTypes = uniqueStrings(propertyGroups.map((group) => group.properties.OutputType));
  const rootNamespaces = uniqueStrings(propertyGroups.map((group) => group.properties.RootNamespace));
  const assemblyNames = uniqueStrings(propertyGroups.map((group) => group.properties.AssemblyName));

  const projectId = `dotnet-project:${safeArtifactId(relativePath)}`;
  return {
    id: projectId,
    path: relativePath,
    identity: {
      id: projectId,
      path: relativePath,
      policy: DOTNETDOC_PROJECT_IDENTITY_POLICY
    },
    resolution: "resolved",
    confidence: "medium",
    provenance: {
      producer: PRODUCER_NAME,
      activity: "project-file-scan",
      contract: DOTNETDOC_PROJECT_DISCOVERY_CONTRACT,
      contractVersion: DOTNETDOC_PROJECT_DISCOVERY_CONTRACT_VERSION
    },
    name: assemblyNames[0] ?? path.basename(relativePath, path.extname(relativePath)),
    fileName: path.basename(relativePath),
    kind: "csharp-project",
    sdk: root?.Sdk ? String(root.Sdk) : null,
    outputType: outputTypes[0] ?? null,
    targetFrameworks,
    rootNamespace: rootNamespaces[0] ?? null,
    assemblyName: assemblyNames[0] ?? null,
    nullable: firstDefinedProperty(propertyGroups, "Nullable"),
    implicitUsings: firstDefinedProperty(propertyGroups, "ImplicitUsings"),
    usesSdkDefaultCompileItems: compileItems.length === 0 && Boolean(root?.Sdk),
    packageReferences,
    projectReferences,
    compileItems,
    propertyGroups,
    source: {
      path: relativePath,
      language: "xml",
      rangeSource: "project-file",
      confidence: "medium"
    },
    metadata: {
      solutionPath: context.solutionPath ?? null
    },
    diagnostics
  };
}

function collectPropertyGroups(root) {
  return asArray(root?.PropertyGroup).map((group) => {
    const properties = {};
    if (group && typeof group === "object") {
      for (const [key, value] of Object.entries(group)) {
        if (key === "Condition" || key === "#text") {
          continue;
        }
        if (isScalar(value)) {
          properties[key] = String(value);
        }
      }
    }
    return {
      condition: group?.Condition ? String(group.Condition) : null,
      properties
    };
  });
}

function collectItemReferences(root, itemName) {
  const results = [];
  for (const itemGroup of asArray(root?.ItemGroup)) {
    for (const item of asArray(itemGroup?.[itemName])) {
      if (!item || typeof item !== "object") {
        continue;
      }
      results.push({
        include: item.Include ? String(item.Include).replaceAll("\\", "/") : null,
        update: item.Update ? String(item.Update).replaceAll("\\", "/") : null,
        remove: item.Remove ? String(item.Remove).replaceAll("\\", "/") : null,
        version: item.Version ? String(item.Version) : null,
        privateAssets: item.PrivateAssets ? String(item.PrivateAssets) : null,
        includeAssets: item.IncludeAssets ? String(item.IncludeAssets) : null,
        excludeAssets: item.ExcludeAssets ? String(item.ExcludeAssets) : null,
        condition: item.Condition ?? itemGroup?.Condition ? String(item.Condition ?? itemGroup.Condition) : null
      });
    }
  }
  return results;
}

function splitTargetFrameworks(value) {
  if (!value) {
    return [];
  }
  return String(value).split(";").map((item) => item.trim()).filter(Boolean);
}

function firstDefinedProperty(propertyGroups, propertyName) {
  const group = propertyGroups.find((item) => item.properties[propertyName] !== undefined);
  return group?.properties[propertyName] ?? null;
}

function sourceKindForProjectPath(relativePath) {
  return path.extname(relativePath).toLowerCase() === ".sln" ? "dotnet-solution" : "dotnet-project";
}

function normalizeReferencePath(projectPath, referencePath) {
  try {
    return normalizePathFromBase(projectPath, referencePath, "project reference path");
  } catch {
    return referencePath.replaceAll("\\", "/");
  }
}

function normalizePathFromBase(basePath, childPath, label) {
  const normalizedChild = String(childPath).replaceAll("\\", "/");
  const joined = path.posix.normalize(path.posix.join(path.posix.dirname(basePath), normalizedChild));
  if (!joined || joined.startsWith("/") || /^[a-zA-Z]:\//.test(joined) || joined.split("/").includes("..")) {
    throw new TypeError(`${label} must stay inside the workspace.`);
  }
  return joined;
}

function normalizeDotnetProjectPath(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty relative path.`);
  }
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized) || normalized.split("/").includes("..")) {
    throw new TypeError(`${label} must be a safe relative path.`);
  }
  if (!DOTNET_PROJECT_EXTENSIONS.has(path.extname(normalized).toLowerCase())) {
    throw new TypeError(`${label} must reference a .sln or .csproj file.`);
  }
  return normalized;
}

function normalizeSafeRelativePath(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty relative path.`);
  }
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized) || normalized.split("/").includes("..")) {
    throw new TypeError(`${label} must be a safe relative path.`);
  }
  if (!normalized.endsWith(".cs")) {
    throw new TypeError(`${label} must reference a .cs file.`);
  }
  return normalized;
}

function normalizeSafeDirectoryPath(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty relative path.`);
  }
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/$/u, "") || ".";
  if (normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized) || normalized.split("/").includes("..")) {
    throw new TypeError(`${label} must be a safe relative path.`);
  }
  return normalized;
}

function normalizeAspNetSurfacePath(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty relative path.`);
  }
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized) || normalized.split("/").includes("..")) {
    throw new TypeError(`${label} must be a safe relative path.`);
  }
  if (!ASPNET_SURFACE_EXTENSIONS.has(path.extname(normalized).toLowerCase())) {
    throw new TypeError(`${label} must reference an ASP.NET markup or C# file.`);
  }
  return normalized;
}

function normalizeMarkupCommentPath(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`${label} must be a non-empty relative path.`);
  }
  const normalized = value.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized || normalized.startsWith("/") || /^[a-zA-Z]:\//.test(normalized) || normalized.split("/").includes("..")) {
    throw new TypeError(`${label} must be a safe relative path.`);
  }
  if (!DOTNET_MARKUP_COMMENT_EXTENSIONS.has(path.extname(normalized).toLowerCase())) {
    throw new TypeError(`${label} must reference an ASP.NET markup or Razor file.`);
  }
  return normalized;
}

async function extractWebFormsSurface(text, relativePath, request) {
  const directive = parseWebFormsDirective(text);
  if (!directive) {
    return {
      endpoints: [],
      diagnostics: [diagnostic("DOTNETDOC_ASPNET_MARKUP_DIRECTIVE_MISSING", "ASP.NET markup file has no Page or Control directive.", "warning", relativePath)]
    };
  }

  const directiveKind = directive.name.toLowerCase() === "page" ? "page" : "control";
  const routeTemplate = toAppRelativePath(relativePath, request.applicationRoot);
  const codeBehindPath = directive.attributes.CodeBehind ?? directive.attributes.CodeFile ?? null;
  const codeBehind = codeBehindPath
    ? await findCodeBehind(relativePath, codeBehindPath, request)
    : null;
  const handler = codeBehind
    ? await extractWebFormsHandler(codeBehind, request, directiveKind)
    : null;
  const source = sourceForSpan(text, relativePath, "aspnet-markup", directive.start, directive.end, "aspnet-webforms-directive", "high");
  const kind = directiveKind === "page" ? "aspnet-webforms-page" : "aspnet-webforms-control";

  return {
    endpoints: [
      {
        id: `aspnet:${safeArtifactId(kind)}:${safeArtifactId(routeTemplate)}`,
        kind,
        framework: "aspnet-webforms",
        name: path.basename(relativePath),
        displayName: `${directive.name} ${routeTemplate}`,
        route: {
          template: routeTemplate,
          normalizedPath: routeTemplate.startsWith("~/") ? `/${routeTemplate.slice(2)}` : routeTemplate,
          source: "webforms-file-path",
          confidence: "high"
        },
        httpMethods: directiveKind === "page" ? ["GET", "POST"] : [],
        routable: directiveKind === "page",
        handler: {
          kind: "webforms-codebehind",
          typeName: directive.attributes.Inherits ?? null,
          memberName: handler?.memberName ?? null,
          source: handler?.source ?? null
        },
        source,
        metadata: {
          webForms: {
            directive: directive.name,
            inherits: directive.attributes.Inherits ?? null,
            codeBehind: codeBehind?.path ?? codeBehindPath,
            masterPageFile: directive.attributes.MasterPageFile ?? null,
            autoEventWireup: directive.attributes.AutoEventWireup ?? null
          }
        }
      }
    ],
    diagnostics: []
  };
}

function extractMarkupCommentsFromText(text, relativePath) {
  const extension = path.extname(relativePath).toLowerCase();
  const candidates = [];
  for (const patternInfo of DOTNET_MARKUP_COMMENT_PATTERNS) {
    if (!patternInfo.extensions.has(extension)) {
      continue;
    }
    for (const match of text.matchAll(patternInfo.pattern)) {
      const start = match.index;
      const end = match.index + match[0].length;
      candidates.push({
        ...patternInfo,
        start,
        end,
        raw: match[0],
        content: normalizeMarkupCommentContent(match[1])
      });
    }
  }

  const accepted = filterOverlappingMarkupComments(candidates);
  const comments = accepted.map((item, index) => {
    const i18n = parseMarkupCommentI18n(item.content);
    return {
      id: `dotnetdoc:markup-comment:${safeArtifactId(relativePath)}:${index + 1}`,
      kind: "dotnet-markup-comment",
      name: markupCommentName(item, relativePath, index),
      commentKind: item.commentKind,
      syntax: item.syntax,
      visibility: item.visibility,
      language: languageForPath(relativePath),
      summary: i18n?.fields.content.localizedText.en ?? i18n?.fields.content.localizedText["zh-CN"] ?? firstNonEmptyLine(item.content) ?? `${item.commentKind} in ${relativePath}`,
      content: item.content,
      source: sourceForSpan(text, relativePath, languageForPath(relativePath), item.start, item.end, item.commentKind, "medium"),
      ...(i18n ? { i18n } : {})
    };
  });

  return {
    comments,
    diagnostics: []
  };
}

function filterOverlappingMarkupComments(candidates) {
  const priority = {
    "webforms-server-comment": 1,
    "razor-comment": 1,
    "html-comment": 2
  };
  const accepted = [];
  for (const candidate of candidates.sort((left, right) => left.start - right.start || priority[left.commentKind] - priority[right.commentKind])) {
    if (accepted.some((item) => rangesOverlap(candidate, item))) {
      continue;
    }
    accepted.push(candidate);
  }
  return accepted.sort((left, right) => left.start - right.start);
}

function rangesOverlap(left, right) {
  return left.start < right.end && right.start < left.end;
}

function normalizeMarkupCommentContent(value) {
  const lines = String(value ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  while (lines.length > 0 && lines[0].trim().length === 0) {
    lines.shift();
  }
  while (lines.length > 0 && lines.at(-1).trim().length === 0) {
    lines.pop();
  }
  const indent = Math.min(...lines.filter((line) => line.trim().length > 0).map((line) => line.match(/^\s*/u)?.[0].length ?? 0));
  return lines.map((line) => line.slice(Number.isFinite(indent) ? indent : 0).trimEnd()).join("\n").trim();
}

function firstNonEmptyLine(value) {
  return String(value ?? "").split(/\r?\n/u).map((line) => line.trim()).find((line) => line.length > 0) ?? null;
}

function markupCommentName(comment, relativePath, index) {
  return `${path.basename(relativePath)} ${comment.commentKind} ${index + 1}`;
}

function parseMarkupCommentI18n(content) {
  const localizedText = {};
  const langBlock = /<lang\b[^>]*>([\s\S]*?)<\/lang>/iu.exec(content);
  if (langBlock) {
    for (const match of langBlock[1].matchAll(/<([A-Za-z][\w.-]*)\b[^>]*>([\s\S]*?)<\/\1>/gu)) {
      localizedText[match[1]] = decodeMarkupText(match[2]);
    }
  }
  for (const match of content.matchAll(/<l\b([^>]*)>([\s\S]*?)<\/l>/giu)) {
    const attributes = parseAttributes(match[1]);
    const locale = attributes.lang ?? attributes.locale ?? attributes["xml:lang"] ?? null;
    if (locale) {
      localizedText[locale] = decodeMarkupText(match[2]);
    }
  }
  const locales = Object.keys(localizedText).filter((locale) => localizedText[locale].trim().length > 0);
  if (locales.length === 0) {
    return null;
  }
  const defaultLocale = locales.includes("en") ? "en" : locales[0];
  return {
    model: "hia-text-i18n",
    defaultLocale,
    locales,
    fields: {
      content: {
        defaultLocale,
        localizedText
      }
    }
  };
}

function decodeMarkupText(value) {
  return String(value ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gu, "$1")
    .replace(/&lt;/gu, "<")
    .replace(/&gt;/gu, ">")
    .replace(/&amp;/gu, "&")
    .replace(/&quot;/gu, "\"")
    .replace(/&apos;/gu, "'")
    .trim();
}

/**
 * @lang zh-CN 合并控制器和 Minimal API 的已证端点及诊断。
 * @lang en Combines controller and Minimal API endpoints with their diagnostics.
 * @param {string} text <lang><zh-CN>未经换行规范化的文件文本。</zh-CN><en>File text with its original newlines.</en></lang>
 * @param {string} relativePath <lang><zh-CN>工件可报告的工作区相对路径。</zh-CN><en>Workspace-relative path suitable for the artifact.</en></lang>
 * @returns {object} <lang><zh-CN>控制器与 Minimal API 的端点、诊断。</zh-CN><en>Endpoints and diagnostics for controllers and Minimal API.</en></lang>
 */
function extractCSharpAspNetEndpoints(text, relativePath) {
  const minimal = extractMinimalApiEndpoints(text, relativePath);
  return {
    endpoints: [...extractAttributeRoutingEndpoints(text, relativePath), ...minimal.endpoints],
    diagnostics: minimal.diagnostics
  };
}

function parseWebFormsDirective(text) {
  const match = /<%@\s*(Page|Control)\b([\s\S]*?)%>/iu.exec(text);
  if (!match) {
    return null;
  }
  return {
    name: match[1],
    attributes: parseAttributes(match[2]),
    start: match.index,
    end: match.index + match[0].length
  };
}

function parseAttributes(text) {
  const result = {};
  for (const match of text.matchAll(/\b([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/gu)) {
    result[match[1]] = match[2];
  }
  return result;
}

async function findCodeBehind(markupPath, codeBehindPath, request) {
  const normalizedCodeBehind = normalizeAspNetSurfacePath(path.posix.join(path.posix.dirname(markupPath), codeBehindPath.replaceAll("\\", "/")), "codeBehind");
  const absolutePath = path.join(request.workspaceRoot, normalizedCodeBehind);
  try {
    await readFile(absolutePath, "utf8");
    return {
      path: normalizedCodeBehind
    };
  } catch {
    return {
      path: normalizedCodeBehind,
      missing: true
    };
  }
}

async function extractWebFormsHandler(codeBehind, request, directiveKind) {
  if (codeBehind.missing) {
    return null;
  }
  const text = await readFile(path.join(request.workspaceRoot, codeBehind.path), "utf8");
  const handlerNames = directiveKind === "page"
    ? ["Page_Init", "Page_Load", "Page_PreRender"]
    : ["Page_Load", "Page_Init", "Page_PreRender"];
  for (const handlerName of handlerNames) {
    const handlerMatch = new RegExp(`\\b(?:protected|public|private|internal)?\\s*(?:override\\s+)?void\\s+${handlerName}\\s*\\(`, "u").exec(text);
    if (handlerMatch) {
      return {
        memberName: handlerName,
        source: sourceForSpan(text, codeBehind.path, "csharp", handlerMatch.index, handlerMatch.index + handlerMatch[0].length, "webforms-codebehind-handler", "medium")
      };
    }
  }
  return null;
}

function extractAttributeRoutingEndpoints(text, relativePath) {
  const lines = splitLinesWithOffsets(text);
  const classes = [];
  for (const match of text.matchAll(/\bclass\s+([A-Za-z_]\w*)\b/gu)) {
    const classLine = lineIndexForOffset(lines, match.index);
    const attributes = attributeGroupsBefore(lines, classLine);
    classes.push({
      name: match[1],
      shortName: match[1].replace(/Controller$/u, ""),
      index: match.index,
      routePrefix: firstRouteTemplate(attributes) ?? "",
      isController: /Controller$/u.test(match[1]) || attributes.some((attribute) => attribute.name === "ApiController"),
      attributes
    });
  }

  const endpoints = [];
  const methodPattern = /\b(?:public|protected|internal)\s+(?:async\s+)?(?:[A-Za-z_][\w.<>,?\[\]\s]*\s+)+([A-Za-z_]\w*)\s*\(/gu;
  for (const match of text.matchAll(methodPattern)) {
    const lineIndex = lineIndexForOffset(lines, match.index);
    const attributes = attributeGroupsBefore(lines, lineIndex);
    const httpRoute = httpRouteFromAttributes(attributes);
    if (!httpRoute) {
      continue;
    }
    const controller = nearestClass(classes, match.index);
    const prefix = controller?.routePrefix ?? "";
    const template = replaceRouteTokens(joinRouteTemplates(prefix, httpRoute.template), controller, match[1]);
    const aspnetCoreMetadata = buildAspNetCoreEndpointMetadata([
      ...(controller?.attributes ?? []),
      ...attributes
    ], {
      endpointName: httpRoute.name,
      routePrefix: prefix,
      routeSource: "attribute-routing"
    });
    endpoints.push({
      id: `aspnet:controller-action:${safeArtifactId(`${controller?.name ?? "controller"}.${match[1]}.${template}`)}`,
      kind: "aspnet-controller-action",
      framework: "aspnet-core",
      name: match[1],
      displayName: `${controller?.name ?? "Controller"}.${match[1]}`,
      route: {
        template,
        normalizedPath: normalizeHttpRoutePath(template),
        source: "attribute-routing",
        confidence: controller?.isController ? "high" : "medium",
        name: aspnetCoreMetadata.endpointName
      },
      httpMethods: httpRoute.methods,
      routable: true,
      handler: {
        kind: "controller-action",
        typeName: controller?.name ?? null,
        memberName: match[1],
        source: sourceForSpan(text, relativePath, "csharp", match.index, match.index + match[0].length, "attribute-routing-action", "medium")
      },
      source: sourceForSpan(text, relativePath, "csharp", match.index, match.index + match[0].length, "attribute-routing-action", "medium"),
      metadata: {
        aspnetCore: {
          controller: controller?.name ?? null,
          attributes: attributes.map((attribute) => attribute.raw),
          classAttributes: (controller?.attributes ?? []).map((attribute) => attribute.raw),
          routePrefix: prefix,
          endpointName: aspnetCoreMetadata.endpointName,
          tags: aspnetCoreMetadata.tags,
          authorization: aspnetCoreMetadata.authorization,
          responses: aspnetCoreMetadata.responses
        }
      }
    });
  }
  return endpoints;
}

/**
 * @lang zh-CN 仅发布完整可解析的路由；其余调用报告定长安全诊断及原文件位置。
 * @lang en Publishes only fully resolved routes and emits a bounded safe diagnostic with the original location otherwise.
 * @param {string} text <lang><zh-CN>保留原行列的 C# 文件文本。</zh-CN><en>C# input preserving original positions.</en></lang>
 * @param {string} relativePath <lang><zh-CN>相对工作区的已核路径。</zh-CN><en>Validated workspace-relative path.</en></lang>
 * @returns {object} <lang><zh-CN>端点和未解析诊断。</zh-CN><en>Endpoints and unresolved diagnostics.</en></lang>
 */
function extractMinimalApiEndpoints(text, relativePath) {
  const endpoints = [];
  const diagnostics = [];
  for (const call of scanMinimalApiRoutes(text, MINIMAL_API_METHODS)) {
    if (call.reason) {
      // <lang><zh-CN>仅输出固定原因和受限位置，不把原表达式或局部路径片段写入公开诊断。</zh-CN><en>Emit only a fixed reason and bounded positions, without exposing the expression or partial path.</en></lang>
      diagnostics.push({
        ...diagnostic("DOTNETDOC_ASPNET_MINIMAL_ROUTE_UNRESOLVED", "Minimal API route could not be resolved statically.", "warning", relativePath, { reason: call.reason }),
        range: sourceForSpan(text, relativePath, "csharp", call.start, call.end, "minimal-api-map", "medium").range
      });
      continue;
    }
    const methodName = call.method;
    // <lang><zh-CN>依次合成外层、内层及终点的前缀与后缀，并保留原先顶层模板。</zh-CN><en>Compose outer and inner prefixes with the endpoint suffix while preserving prior top-level templates.</en></lang>
    const template = call.prefixes.length === 0
      ? call.suffix || "/"
      : [...call.prefixes, call.suffix].reduce((prefix, suffix) => `${prefix.replace(/\/+$/u, "")}/${suffix.replace(/^\/+/u, "")}`);
    const statement = statementFromIndex(text, call.start);
    const aspnetCoreMetadata = parseMinimalApiFluentMetadata(statement);
    endpoints.push({
      id: `aspnet:minimal-api:${safeArtifactId(`${methodName}.${template}`)}`,
      kind: "aspnet-minimal-api-endpoint",
      framework: "aspnet-core",
      name: methodName,
      displayName: `${methodName} ${template}`,
      route: {
        template,
        normalizedPath: normalizeHttpRoutePath(template),
        source: "minimal-api-map",
        confidence: "medium",
        name: aspnetCoreMetadata.endpointName
      },
      httpMethods: MINIMAL_API_METHODS[methodName] ?? [],
      routable: true,
      handler: {
        kind: "minimal-api-delegate",
        typeName: null,
        memberName: methodName,
        source: sourceForSpan(text, relativePath, "csharp", call.start, call.end, "minimal-api-map", "medium")
      },
      source: sourceForSpan(text, relativePath, "csharp", call.start, call.end, "minimal-api-map", "medium"),
      metadata: {
        aspnetCore: {
          mapMethod: methodName,
          endpointName: aspnetCoreMetadata.endpointName,
          tags: aspnetCoreMetadata.tags,
          authorization: aspnetCoreMetadata.authorization,
          responses: aspnetCoreMetadata.responses,
          fluentCalls: aspnetCoreMetadata.fluentCalls
        }
      }
    });
  }
  return { endpoints, diagnostics };
}

/**
 * 将LF/CRLF源码分成行，并保留原始JavaScript UTF-16偏移，避免属性绑定跨行漂移。
 * @lang en Splits LF/CRLF source into lines while preserving original JavaScript UTF-16 offsets so attribute binding cannot drift between lines.
 * @param {string} text <lang><zh-CN>未经换行归一化的原始源码。</zh-CN><en>Original source without newline normalization.</en></lang>
 * @returns {Array<{text: string, offset: number}>} <lang><zh-CN>每行正文与原始起始偏移，含尾空行；不扩大独立CR分行支持。</zh-CN><en>Line bodies and original start offsets, including a trailing empty line; does not add standalone-CR line splitting.</en></lang>
 */
function splitLinesWithOffsets(text) {
  // <lang><zh-CN>行表仅在本次扫描中使用；offset对应原文而非删除CR后的字符串。</zh-CN><en>The line table belongs to this scan; offsets refer to the original text rather than a CR-stripped string.</en></lang>
  const lines = [];
  // <lang><zh-CN>下一行起点随已匹配分隔符推进；CRLF占两个UTF-16单元。</zh-CN><en>The next line starts after the matched separator; CRLF occupies two UTF-16 code units.</en></lang>
  let offset = 0;
  for (const separator of text.matchAll(/\r?\n/gu)) {
    // <lang><zh-CN>正文不含分隔符，但起点始终保留原文位置；禁止假设每次只增加一个换行单元。</zh-CN><en>Line bodies omit separators while starts retain original positions; never assume every separator adds only one code unit.</en></lang>
    lines.push({ text: text.slice(offset, separator.index), offset });
    offset = separator.index + separator[0].length;
  }
  // <lang><zh-CN>补最后一行以保持空文本和以换行结束文本的旧数组形态。</zh-CN><en>Append the last line to retain the previous array shape for empty and newline-terminated text.</en></lang>
  lines.push({ text: text.slice(offset), offset });
  return lines;
}

function lineIndexForOffset(lines, offset) {
  let result = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (lines[index].offset > offset) {
      break;
    }
    result = index;
  }
  return result;
}

function attributeGroupsBefore(lines, declarationLineIndex) {
  const attributeLines = [];
  for (let index = declarationLineIndex - 1; index >= 0; index -= 1) {
    const line = lines[index].text.trim();
    if (line.length === 0) {
      continue;
    }
    if (!line.startsWith("[")) {
      break;
    }
    attributeLines.unshift(line);
  }
  const attributes = [];
  for (const line of attributeLines) {
    for (const match of line.matchAll(/\[\s*([A-Za-z_][\w.]*)\s*(?:Attribute)?\s*(?:\(([^)]*)\))?/gu)) {
      const name = match[1].split(".").at(-1).replace(/Attribute$/u, "");
      const argumentsInfo = parseAttributeArguments(match[2] ?? "");
      attributes.push({
        name,
        raw: match[0],
        firstString: argumentsInfo.strings[0] ?? null,
        arguments: argumentsInfo
      });
    }
  }
  return attributes;
}

function firstRouteTemplate(attributes) {
  const route = attributes.find((attribute) => attribute.name === "Route" || attribute.name === "RoutePrefix");
  return route?.firstString ?? null;
}

function httpRouteFromAttributes(attributes) {
  for (const attribute of attributes) {
    if (HTTP_ATTRIBUTE_METHODS[attribute.name]) {
      return {
        methods: HTTP_ATTRIBUTE_METHODS[attribute.name],
        template: attribute.firstString ?? "",
        name: attribute.arguments.named.Name ?? null
      };
    }
  }
  const route = attributes.find((attribute) => attribute.name === "Route");
  if (route) {
    return {
      methods: [],
      template: route.firstString ?? "",
      name: route.arguments.named.Name ?? null
    };
  }
  return null;
}

function parseAttributeArguments(value) {
  const text = String(value ?? "");
  const named = {};
  for (const match of text.matchAll(/\b([A-Za-z_]\w*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^,\s)]+))/gu)) {
    named[match[1]] = match[2] ?? match[3] ?? match[4] ?? "";
  }
  return {
    raw: text.trim(),
    strings: quotedStrings(text),
    numbers: numericArguments(text),
    statusCodes: statusCodeArguments(text),
    named
  };
}

function buildAspNetCoreEndpointMetadata(attributes, options) {
  return {
    endpointName: options.endpointName ?? null,
    routePrefix: options.routePrefix ?? null,
    routeSource: options.routeSource,
    tags: tagsFromAttributes(attributes),
    authorization: authorizationFromAttributes(attributes),
    responses: responsesFromAttributes(attributes)
  };
}

function parseMinimalApiFluentMetadata(statement) {
  const requireAuthorizationCalls = [...statement.matchAll(/\.RequireAuthorization\s*\(([^)]*)\)/gu)].map((match) => parseAttributeArguments(match[1] ?? ""));
  const allowAnonymous = /\.AllowAnonymous\s*\(/u.test(statement);
  const producesCalls = [...statement.matchAll(/\.Produces(?:<[^>]+>)?\s*\(([^)]*)\)/gu)].map((match) => parseAttributeArguments(match[1] ?? ""));
  const fluentCalls = [...statement.matchAll(/\.([A-Za-z_]\w*)\s*\(/gu)].map((match) => match[1]);
  const policies = uniqueStrings(requireAuthorizationCalls.flatMap((call) => call.strings));

  return {
    endpointName: firstFluentString(statement, "WithName"),
    tags: allFluentStrings(statement, "WithTags"),
    authorization: {
      required: requireAuthorizationCalls.length > 0 && !allowAnonymous,
      allowAnonymous,
      policies,
      roles: [],
      source: requireAuthorizationCalls.length > 0 || allowAnonymous ? "minimal-api-fluent" : "none",
      confidence: requireAuthorizationCalls.length > 0 || allowAnonymous ? "medium" : "unknown"
    },
    responses: producesCalls.map((call) => ({
      statusCode: firstStatusCode(call),
      contentTypes: call.strings.filter((item) => item.includes("/")),
      source: "minimal-api-fluent",
      raw: call.raw
    })),
    fluentCalls
  };
}

function authorizationFromAttributes(attributes) {
  const allowAnonymous = attributes.some((attribute) => attribute.name === "AllowAnonymous");
  const authorizeAttributes = attributes.filter((attribute) => attribute.name === "Authorize");
  const policies = uniqueStrings(authorizeAttributes.map((attribute) => attribute.arguments.named.Policy ?? (attribute.arguments.named.Roles ? null : attribute.firstString)));
  const roles = uniqueStrings(authorizeAttributes.flatMap((attribute) => splitCommaList(attribute.arguments.named.Roles)));
  return {
    required: authorizeAttributes.length > 0 && !allowAnonymous,
    allowAnonymous,
    policies,
    roles,
    source: authorizeAttributes.length > 0 || allowAnonymous ? "attributes" : "none",
    confidence: authorizeAttributes.length > 0 || allowAnonymous ? "medium" : "unknown"
  };
}

function tagsFromAttributes(attributes) {
  return uniqueStrings(attributes
    .filter((attribute) => attribute.name === "Tags" || attribute.name === "EndpointSummary")
    .flatMap((attribute) => attribute.arguments.strings));
}

function responsesFromAttributes(attributes) {
  return attributes
    .filter((attribute) => attribute.name === "ProducesResponseType" || attribute.name === "Produces")
    .map((attribute) => ({
      statusCode: firstStatusCode(attribute.arguments),
      contentTypes: attribute.name === "Produces" ? attribute.arguments.strings.filter((item) => item.includes("/")) : [],
      source: "attributes",
      raw: attribute.raw
    }));
}

function firstFluentString(statement, methodName) {
  const match = new RegExp(`\\.${methodName}\\s*\\(([^)]*)\\)`, "u").exec(statement);
  return match ? quotedStrings(match[1])[0] ?? null : null;
}

function allFluentStrings(statement, methodName) {
  return uniqueStrings([...statement.matchAll(new RegExp(`\\.${methodName}\\s*\\(([^)]*)\\)`, "gu"))]
    .flatMap((match) => quotedStrings(match[1])));
}

function statementFromIndex(text, start) {
  const end = text.indexOf(";", start);
  return end === -1 ? text.slice(start) : text.slice(start, end + 1);
}

function quotedStrings(value) {
  return [...String(value ?? "").matchAll(/"([^"]*)"|'([^']*)'/gu)].map((match) => match[1] ?? match[2] ?? "");
}

function numericArguments(value) {
  return [...String(value ?? "").matchAll(/(?:^|[,(]\s*)(\d{3})(?=\s*[,)]|$)/gu)].map((match) => Number.parseInt(match[1], 10));
}

function statusCodeArguments(value) {
  return [...String(value ?? "").matchAll(/\bStatusCodes\.Status(\d{3})[A-Za-z0-9_]*\b/gu)].map((match) => Number.parseInt(match[1], 10));
}

function firstStatusCode(argumentsInfo) {
  return argumentsInfo.numbers[0] ?? argumentsInfo.statusCodes[0] ?? null;
}

function splitCommaList(value) {
  if (!value) {
    return [];
  }
  return String(value).split(",").map((item) => item.trim()).filter(Boolean);
}

function firstStringArgument(value) {
  const match = /"([^"]*)"|'([^']*)'/u.exec(value);
  return match?.[1] ?? match?.[2] ?? null;
}

function nearestClass(classes, index) {
  let candidate = null;
  for (const classInfo of classes) {
    if (classInfo.index < index) {
      candidate = classInfo;
    }
  }
  return candidate;
}

function joinRouteTemplates(prefix, suffix) {
  if (!prefix) {
    return suffix || "/";
  }
  if (!suffix) {
    return prefix;
  }
  return `${prefix.replace(/\/$/u, "")}/${suffix.replace(/^\//u, "")}`;
}

function replaceRouteTokens(template, controller, actionName) {
  return String(template || "/")
    .replaceAll("[controller]", controller?.shortName ?? "controller")
    .replaceAll("[action]", actionName);
}

function normalizeHttpRoutePath(template) {
  const value = String(template || "/");
  if (value.startsWith("~/")) {
    return `/${value.slice(2)}`;
  }
  return value.startsWith("/") ? value : `/${value}`;
}

function toAppRelativePath(relativePath, applicationRoot) {
  const normalizedRoot = applicationRoot === "." ? "" : `${applicationRoot.replace(/\/$/u, "")}/`;
  const withoutRoot = normalizedRoot && relativePath.startsWith(normalizedRoot)
    ? relativePath.slice(normalizedRoot.length)
    : relativePath;
  return `~/${withoutRoot.replace(/^\//u, "")}`;
}

function sourceForSpan(text, relativePath, language, start, end, rangeSource, confidence) {
  return {
    path: relativePath,
    language,
    rangeSource,
    confidence,
    range: {
      start: positionForOffset(text, start),
      end: positionForOffset(text, end)
    }
  };
}

function positionForOffset(text, offset) {
  const before = text.slice(0, offset);
  const lines = before.split(/\r?\n/u);
  return {
    line: lines.length,
    column: lines.at(-1).length + 1
  };
}

function languageForPath(relativePath) {
  const extension = path.extname(relativePath).toLowerCase();
  if (extension === ".cs") {
    return "csharp";
  }
  if (extension === ".aspx") {
    return "aspx";
  }
  if (extension === ".ascx") {
    return "ascx";
  }
  if (extension === ".master") {
    return "aspnet-master";
  }
  if (extension === ".cshtml" || extension === ".razor") {
    return "razor";
  }
  return "aspnet-markup";
}

function asArray(value) {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

function uniqueStrings(values) {
  return [...new Set(values.filter((value) => typeof value === "string" && value.trim().length > 0))];
}

function compareStableText(left, right) {
  return left.localeCompare(right);
}

function isScalar(value) {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function diagnostic(code, message, severity, pathValue, metadata = {}) {
  return {
    code,
    message,
    severity,
    source: pathValue ? { path: pathValue } : null,
    metadata
  };
}

function safeArtifactId(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-|-$/g, "") || "input";
}

function escapeXmlAttribute(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("\"", "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

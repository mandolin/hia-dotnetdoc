/** @file @lang zh-CN 冻结六包并从同一组字节独立验证实际编译、提取与阅读。 @lang en Freeze six archives and verify real compilation, extraction and reading from the same bytes independently. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { resolveNpmInvocation } = require("../../scripts/npm-invocation.cjs");
const repo = fileURLToPath(new URL("../../", import.meta.url));
const fixture = fileURLToPath(new URL("./sample/", import.meta.url));
const version = "1.0.1";
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const sri = (bytes, hash = "sha512") => hash + "-" + createHash(hash).update(bytes).digest("base64");

/** @lang zh-CN 启动实际入口，记录诊断但禁止隐式 shell 展开路径。 @lang en Run the real executable and capture diagnostics without implicit shell expansion of paths. */
function run(command, args, cwd = repo, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(command + " " + args[0] + " failed\n" + (result.error ?? "") + "\n" + result.stdout + "\n" + result.stderr);
  return result.stdout.trim();
}

const npm = resolveNpmInvocation(process.execPath, process.env.npm_execpath, process.platform);
// <lang><zh-CN>归档验证要求实际 npm JavaScript 入口，避免 shell fallback 误解释参数。</zh-CN><en>Require the real npm JavaScript entry so shell fallbacks cannot reinterpret arguments.</en></lang>
assert.equal(npm.command, process.execPath);
const npmRun = (args, cwd, env) => run(npm.command, [npm.args[0], ...args], cwd, env);
const plan = read(path.join(repo, "release-plan.json"));
const [mode, archiveArg, consumerArg] = process.argv.slice(2);
const archives = path.resolve(archiveArg);
assert.equal(plan.version, version);
assert.equal(plan.packages.length, 6);

/** @lang zh-CN 从发布源码打包一次，校验测试附加提交未改动任何包路径。 @lang en Pack the release source once and ensure the added verification commit did not change any package paths. */
function pack() {
  fs.mkdirSync(archives, { recursive: false });
  const sourceCommit = run("git", ["log", "-1", "--format=%H", "--", "release-plan.json"]);
  run("git", ["diff", "--exit-code", sourceCommit, "--", "packages", "package-lock.json", "release-plan.json"]);
  const packages = plan.packages.map(item => {
    const [record] = JSON.parse(npmRun(["pack", "--json", "--ignore-scripts", "--pack-destination", archives], path.join(repo, item.directory)));
    assert.equal(record.name, item.name);
    assert.equal(record.version, version);
    const bytes = fs.readFileSync(path.join(archives, record.filename));
    assert.equal(sri(bytes), record.integrity);
    const manifest = read(path.join(repo, item.directory, "package.json"));
    return { name: item.name, version, filename: record.filename, integrity: record.integrity, bytes: bytes.length, files: record.entryCount, dependencies: manifest.dependencies };
  });
  write(path.join(archives, "manifest.json"), { version, sourceCommit, packages });
}

/** @lang zh-CN 验证静态条目和授权源码字节，包括渲染器公布的行号与摘要。 @lang en Check static entries and authorized source bytes, including the renderer's published anchors and digests. */
function checkAssets(site, sample, entries) {
  let sourceAssets = 0;
  for (const entry of entries) {
    const href = entry.noScriptPagePath;
    assert(fs.readFileSync(path.join(site, href), "utf8").includes('id="' + entry.id + '"'));
    const asset = entry.source?.publicAsset;
    if (!asset) continue;
    const lines = fs.readFileSync(path.join(sample, entry.source.path), "utf8").split(/\r?\n/u);
    const { start, end } = entry.source.range;
    const text = lines.slice(start.line - 1, end?.line ?? start.line).join("\n");
    const [page, anchor] = asset.linkUrl.split("#");
    assert.equal(fs.readFileSync(path.join(site, asset.relativeUrl), "utf8"), text);
    assert.equal(asset.digest, sri(Buffer.from(text), "sha384"));
    assert.equal(anchor, "L" + start.line);
    assert(fs.readFileSync(path.join(site, page), "utf8").includes('id="' + anchor + '"'));
    sourceAssets++;
  }
  return sourceAssets;
}

/** @lang zh-CN 消费同一组归档并从真实 .NET 源码生成两种语言；独立核端点与继承。 @lang en Consume the same archives and generate both languages from real .NET source, independently checking endpoints and inheritance. */
function consume() {
  const consumer = path.resolve(consumerArg);
  const manifest = read(path.join(archives, "manifest.json"));
  const byName = new Map(manifest.packages.map(item => [item.name, item]));
  assert.equal(manifest.version, version);
  assert.deepEqual([...byName.keys()], plan.packages.map(item => item.name));
  fs.mkdirSync(consumer, { recursive: false });

  // <lang><zh-CN>预先验包摘要并隔离 npm 缓存、.NET 配置和工作目录。</zh-CN><en>Verify archive digests before use and isolate npm cache, .NET configuration and the working directory.</en></lang>
  const env = { ...process.env, NPM_CONFIG_CACHE: path.join(consumer, "npm-cache"), DOTNET_CLI_HOME: path.join(consumer, "dotnet-home"), NUGET_PACKAGES: path.join(consumer, "nuget-cache"), DOTNET_NOLOGO: "1", DOTNET_CLI_TELEMETRY_OPTOUT: "1" };
  const dependencies = { "@hia-doc/cli": "1.0.0" };
  for (const [name, item] of byName) {
    const tgz = path.join(archives, item.filename);
    assert.equal(sri(fs.readFileSync(tgz)), item.integrity);
    dependencies[name] = "file:" + path.relative(consumer, tgz).split(path.sep).join("/");
  }
  write(path.join(consumer, "package.json"), { name: "dotnetdoc-maintenance-consumer", private: true, dependencies });
  const flags = ["--ignore-scripts", "--engine-strict", "--strict-peer-deps", "--no-audit", "--no-fund", "--registry=https://registry.npmjs.org"];
  npmRun(["install", "--package-lock-only", ...flags], consumer, env);
  npmRun(["ci", ...flags], consumer, env);
  const lock = read(path.join(consumer, "package-lock.json"));
  for (const [name, item] of byName) {
    const relative = "node_modules/" + name;
    const locked = lock.packages[relative];
    const actual = read(path.join(consumer, relative, "package.json"));
    assert.equal(locked.resolved, dependencies[name]);
    assert.equal(locked.integrity, item.integrity);
    assert.equal(actual.version, version);
    assert.equal(actual.name, name);
    assert.deepEqual(actual.dependencies, item.dependencies);
    const occurrences = Object.keys(lock.packages).filter(key => key.endsWith(relative));
    assert.deepEqual(occurrences, [relative]);
  }

  // <lang><zh-CN>使用实际 CLI、真实编译器 XML 和实跑路由表，动态前缀为反例。</zh-CN><en>Use the installed CLIs, real compiler XML, and the runtime route table; the dynamic prefix is a negative control.</en></lang>
  const runnerRoot = path.join(consumer, "node_modules/@hia-doc/dotnetdoc-runner");
  const runner = path.join(runnerRoot, read(path.join(runnerRoot, "package.json")).bin["hia-dotnetdoc"]);
  const cli = path.join(consumer, "node_modules/@hia-doc/cli/dist/index.js");
  const sample = path.join(consumer, "sample");
  fs.cpSync(fixture, sample, { recursive: true });
  // <lang><zh-CN>消费者位于仓库之外，复制 SDK 选择策略并在编译前核实际工具。</zh-CN><en>The consumer is outside the checkout, so copy the SDK selection policy and check the actual SDK before compilation.</en></lang>
  fs.copyFileSync(path.join(repo, "global.json"), path.join(consumer, "global.json"));
  const sdk = run("dotnet", ["--version"], sample, env);
  assert.match(sdk, /^10\./u);
  assert.equal(run(process.execPath, [runner, "--version"], sample, env), version);
  const project = "ReadingAudit.csproj";
  run("dotnet", ["build", project, "-c", "Release", "--nologo"], sample, env);
  run("dotnet", ["build", "RouteOracle.csproj", "-c", "Release", "--nologo", "--output", "oracle"], path.join(sample, "route-oracle"), env);
  const runtime = JSON.parse(run("dotnet", ["oracle/RouteOracle.dll"], path.join(sample, "route-oracle"), env).split(/\r?\n/u).at(-1));
  assert.deepEqual(runtime, ["/api/{org}/books/{id:int}", "/audit/", "/health", "/runtime-only/read"]);
  run(process.execPath, [runner, "--config", "dotnetdoc.config.json"], sample, env);
  const route = read(path.join(sample, "out/routes.dotnetdoc.json"));
  const staticRoutes = route.endpoints.map(endpoint => endpoint.route.template).sort();
  assert.deepEqual(staticRoutes, runtime.filter(endpoint => endpoint !== "/runtime-only/read"));
  assert.equal(route.contractVersion, "1.0.0");
  assert.equal(route.producer.version, version);
  assert.deepEqual(route.diagnostics.map(({ code, severity }) => [code, severity]), [["DOTNETDOC_ASPNET_MINIMAL_ROUTE_UNRESOLVED", "warning"]]);
  assert.doesNotMatch(JSON.stringify(route.diagnostics), /runtime-only|ConfigurePrefix/u);

  // <lang><zh-CN>两条生成链核同一供体、两语正文、局部优先和派生源码。</zh-CN><en>Check the same donors, both languages, local precedence and derived-source locations through both extraction modes.</en></lang>
  const proofs = [];
  const symbolCases = [
    ["T:ReadingAudit.Deep.Namespace.Reader`1", "T:ReadingAudit.Deep.Namespace.Base", ["基类说明。", "Base description."]],
    ["M:ReadingAudit.Deep.Namespace.Reader`1.Read", "M:ReadingAudit.Deep.Namespace.Base.Read", ["基本读取说明。", "Basic read description."]],
  ];
  for (const kind of ["native", "compiler"]) {
    const artifact = read(path.join(sample, "out", kind + ".hia.json"));
    const sourceMap = read(path.join(sample, "out", kind + ".doc-source-map.json"));
    const find = name => artifact.symbols.find(symbol => symbol.metadata.dotnetdoc.memberName === name);
    assert.equal(sourceMap.contractVersion, "1.1.0");
    for (const [id, donorId, expected] of symbolCases) {
      const child = find(id);
      const parent = find(donorId);
      assert.deepEqual(child.metadata.dotnetdoc.summaryInheritance, { assemblyName: "ReadingAudit", memberName: donorId });
      assert.deepEqual(child.i18n.fields.summary, parent.i18n.fields.summary);
      assert.deepEqual(["zh-CN", "en"].map(locale => child.i18n.fields.summary.localizedText[locale]), expected);
      assert.equal(child.source.definedIn.relativePath, "Source.cs");
      assert.notEqual(child.source.definedIn.position.line, parent.source.definedIn.position.line);
    }
    const local = find("T:ReadingAudit.Deep.Namespace.LocalReader");
    assert.equal(local.i18n.fields.summary.localizedText.en, "Local reader.");
    assert.equal(local.metadata.dotnetdoc.summaryInheritance, undefined);
    for (const [index, locale] of ["zh-CN", "en"].entries()) {
      const site = path.join(sample, "site", kind, locale);
      run(process.execPath, [cli, "docs", "build", "--config", "hia-" + locale + ".config.json", "--project-manifest", "hia-" + kind + ".project.json", "--out", site, "--locale", locale], sample, env);
      const data = read(path.join(site, "project-index.json"));
      assert.equal(data.project.defaultLocale, locale);
      assert.equal(data.entries.filter(entry => entry.kind === "aspnet-endpoint").length, 3);
      for (const [member, , summary] of symbolCases) {
        const symbol = find(member);
        const entry = data.entries.find(item => item.symbolId === symbol.id);
        assert.equal(entry.i18n.fields.summary.resolutions[locale].usedFallback, false);
        assert(fs.readFileSync(path.join(site, entry.noScriptPagePath), "utf8").includes(summary[index]));
      }
      const sourceAssets = checkAssets(site, sample, data.entries);
      assert.equal(sourceAssets, data.entries.filter(entry => !!entry.source).length);
      proofs.push({ kind, locale, staticPages: data.entries.length, sourceAssets });
    }
  }
  const proof = { sourceCommit: manifest.sourceCommit, archiveManifestIntegrity: sri(fs.readFileSync(path.join(archives, "manifest.json"))), platform: process.platform, node: process.version, sdk, npm: npmRun(["--version"], consumer, env), packages: manifest.packages.map(({ name, integrity }) => ({ name, integrity })), runtimeRoutes: runtime, staticRoutes, routeWarning: route.diagnostics[0].code, inherited: symbolCases.map(([member, donor]) => ({ member, donor })), portals: proofs };
  write(path.join(consumer, "proof.json"), proof);
  console.log(JSON.stringify(proof));
}

assert(["pack", "consume"].includes(mode));
if (mode === "pack") pack();
else consume();

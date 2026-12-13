/** @file @lang zh-CN 用正式可信入口对固定的 .NET 维护批进行只读发布预检。 @lang en Run a read-only publication preflight on the pinned .NET maintenance batch from its trusted entrypoint. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = "mandolin/hia-dotnetdoc";
const workflow = ".github/workflows/npm-trusted-publish.yml";
const root = fileURLToPath(new URL("../", import.meta.url));
const registry = "https://registry.npmjs.org";
const packageNames = [
  "dotnetdoc-spec", "dotnet-xml-doc-extractor", "dotnetdoc-adapter",
  "dotnet-source-extractor", "dotnetdoc-runner", "dotnetdoc-producer",
].map(name => "@hia-doc/" + name);
const commit = /^[0-9a-f]{40}$/u;
const sha256 = /^[0-9a-f]{64}$/u;
const sha512 = /^sha512-[A-Za-z0-9+/]{86}==$/u;
const digest = (bytes, sri = false) => sri
  ? "sha512-" + createHash("sha512").update(bytes).digest("base64")
  : createHash("sha256").update(bytes).digest("hex");

/** @lang zh-CN 固定正式工作流身份，只有本地明确模式可留下未核 OIDC 的证据。 @lang en Require the formal workflow identity; only the explicit local mode may produce evidence without OIDC. */
export function verifyCaller(env, local) {
  if (local) {
    assert.notEqual(env.GITHUB_ACTIONS, "true", "Local verification cannot skip hosted OIDC");
    return;
  }
  assert.equal(env.GITHUB_REPOSITORY, repo);
  assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
  assert.equal(env.GITHUB_REF, "refs/heads/main");
  assert.equal(env.GITHUB_WORKFLOW_REF, repo + "/" + workflow + "@refs/heads/main");
}

/** @lang zh-CN 限制计划的六包范围、归档身份、闭包顺序及已冻结的公开标签。 @lang en Limit the plan to its six-package scope, archive identity, dependency order and frozen public tags. */
export function validatePlan(plan) {
  assert.equal(plan.version, "1.0.1");
  assert.equal(plan.tag, "latest");
  assert.equal(plan.publicationApproved, false);
  assert.match(plan.controlRevision, commit);
  const build = plan.build;
  assert.equal(build.repository, repo);
  assert.equal(build.branch, "codex/wp170-dotnetdoc-maintenance");
  assert.equal(build.workflow, ".github/workflows/dotnetdoc-maintenance-verification.yml");
  assert.equal(build.name, "dotnetdoc-maintenance-archives");
  assert.equal(build.event, "push");
  assert.match(build.sourceCommit, commit);
  assert.match(build.buildCommit, commit);
  assert.match(build.artifactSha256, sha256);
  assert.match(build.manifestIntegrity, sha512);
  for (const id of [build.runId, build.artifactId]) assert(Number.isSafeInteger(id) && id > 0);

  // <lang><zh-CN>依赖必须先于调用者可用。顺序按波次校验，并禁止同一包重复。</zh-CN><en>Dependencies must be available before their consumers. Validate wave order and reject duplicates.</en></lang>
  assert.deepEqual(plan.packages.map(item => item.name), packageNames);
  assert.deepEqual(plan.waves.flat(), packageNames);
  assert.deepEqual(plan.waves.map(wave => wave.length), [1, 2, 1, 1, 1]);
  const waveOf = new Map(plan.waves.flatMap((wave, i) => wave.map(name => [name, i])));
  for (const item of plan.packages) {
    const name = item.name.split("/")[1];
    assert.equal(item.directory, "packages/" + name);
    assert.equal(item.file, "hia-doc-" + name + "-" + plan.version + ".tgz");
    assert(Number.isSafeInteger(item.bytes) && item.bytes > 0 && item.bytes <= 1024 * 1024);
    assert.match(item.sha256, sha256);
    assert.match(item.integrity, sha512);
    assert.equal(item.baseline.name, item.name);
    assert.equal(item.baseline.latest, "1.0.0");
    assert.equal(item.baseline.next, "1.0.0-rc.2");
    for (const hash of [item.baseline.latestIntegrity, item.baseline.nextIntegrity]) assert.match(hash, sha512);
    for (const [dependency, version] of Object.entries(item.dependencies ?? {})) {
      if (!dependency.startsWith("@hia-doc/")) continue;
      assert.equal(version, plan.version);
      assert(waveOf.has(dependency) && waveOf.get(dependency) < waveOf.get(item.name), "Dependency must precede " + item.name);
    }
  }
}

/** @lang zh-CN 确认候选在默认源码历史中，其公开文件与已通过验收的原提交内容一致。 @lang en Confirm ancestry and match public package files to the exact source revision already verified. */
export function verifySource(plan) {
  execFileSync("git", ["merge-base", "--is-ancestor", plan.build.sourceCommit, "HEAD"], { cwd: root, stdio: "ignore" });
  execFileSync("git", ["diff", "--exit-code", plan.build.sourceCommit, "--", "packages", "package-lock.json", "release-plan.json"], { cwd: root, stdio: "ignore" });
}

/** @lang zh-CN 用来源、文件名、字节长度、双摘要和实际归档内清单核验本批六包。 @lang en Verify the six archives by source, filename, length, both digests and actual packed manifests. */
export function verifyArchives(plan, zip, directory, zipMember) {
  const bytes = zipMember(zip, "manifest.json");
  assert.equal(digest(bytes, true), plan.build.manifestIntegrity);
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.sourceCommit, plan.build.sourceCommit);
  assert.equal(manifest.version, plan.version);
  assert.equal(manifest.packages.length, plan.packages.length);
  for (const item of plan.packages) {
    const row = manifest.packages.find(pkg => pkg.name === item.name);
    assert.equal(row?.filename, item.file);
    assert.equal(row.integrity, item.integrity);
    assert.equal(row.version, plan.version);
    assert.deepEqual(row.dependencies, item.dependencies);
    const packed = zipMember(zip, item.file);
    assert.equal(packed.length, item.bytes);
    assert.equal(digest(packed), item.sha256);
    assert.equal(digest(packed, true), item.integrity);

    // <lang><zh-CN>只读 tar 内规范条目，不展开归档目录，也不重新打包。</zh-CN><en>Read only the canonical manifest member, without extracting archive directories or repacking.</en></lang>
    const file = path.join(directory, item.file);
    writeFileSync(file, packed, { flag: "wx", mode: 0o600 });
    const actual = JSON.parse(execFileSync("tar", ["-xOzf", file, "package/package.json"], { maxBuffer: 128 * 1024, timeout: 10_000 }));
    assert.equal(actual.name, item.name);
    assert.equal(actual.version, plan.version);
    assert.equal(actual.private, undefined);
    assert.equal(actual.publishConfig?.provenance, true);
    assert.equal(actual.publishConfig?.access, "public");
    assert.equal(actual.repository?.url, "git+https://github.com/" + repo + ".git");
    assert.equal(actual.repository?.directory, item.directory);
    assert.deepEqual(actual.dependencies, item.dependencies);
  }
}

/** @lang zh-CN 只读查询匿名 Registry，沿用已审批的版本和标签基线检查。 @lang en Read anonymous registry metadata and reuse the established stable-slot and tag-baseline checks. */
async function checkRegistry(items, version, checkStablePreflightRegistry) {
  return Promise.all(items.map(async item => {
    const response = await fetch(registry + "/" + encodeURIComponent(item.name), {
      headers: { Accept: "application/vnd.npm.install-v1+json", "Cache-Control": "no-cache" },
      redirect: "error", signal: AbortSignal.timeout(25_000),
    });
    return checkStablePreflightRegistry(item.baseline, version, response.status, response.ok ? await response.json() : undefined);
  }));
}

/** @lang zh-CN 先验已批准规则和归档，逐包核可信身份。所有凭据由共享只读检查消耗，无 Registry 写入。 @lang en Verify plan and archives, then attest the trusted identity per package. Shared read-only checks consume credentials without registry writes. */
async function main(args, env) {
  const [controlDirectory, flag] = args;
  assert(controlDirectory && (args.length === 1 || (args.length === 2 && flag === "--local")));
  const local = flag === "--local";
  verifyCaller(env, local);
  const planBytes = readFileSync(path.join(root, "release/dotnetdoc-1.0.1.json"));
  assert.equal(digest(planBytes), env.DOTNETDOC_PLAN_SHA256, "Frozen plan digest changed");
  const plan = JSON.parse(planBytes);
  validatePlan(plan);
  verifySource(plan);

  // <lang><zh-CN>沿用原正式入口的共享校验实现，对该 checkout 的固定版本再验一次。</zh-CN><en>Reuse the formal entry's shared checks and verify the pinned control checkout before loading it.</en></lang>
  const control = path.resolve(controlDirectory);
  const revision = execFileSync("git", ["rev-parse", "HEAD"], { cwd: control, encoding: "utf8" }).trim();
  assert.equal(revision, plan.controlRevision);
  const { getArtifact, probeOidc, zipMember } = await import(pathToFileURL(path.join(control, "scripts/publish-npm-candidate.mjs")));
  const { checkStablePreflightRegistry } = await import(pathToFileURL(path.join(control, "scripts/npm-stable-preflight.mjs")));
  const directory = mkdtempSync(path.join(tmpdir(), "dotnetdoc-audit-"));
  try {
    const zip = path.join(directory, "frozen.zip");
    await getArtifact(plan.build, zip, env.GH_TOKEN, plan.build);
    verifyArchives(plan, zip, directory, zipMember);
    const observations = await checkRegistry(plan.packages, plan.version, checkStablePreflightRegistry);
    for (const item of plan.packages) {
      const authority = local ? { verified: false, status: null } : await probeOidc(item.name, env);
      const receipt = { name: item.name, version: plan.version, integrity: item.integrity, latest: observations.find(row => row.name === item.name).latest, next: item.baseline.next, oidcStatus: authority.status, verified: authority.verified };
      console.log(JSON.stringify(receipt));
      if (!local) assert(authority.verified, "Trusted publisher rejected the formal workflow for " + item.name);
    }
    console.log(JSON.stringify({ version: plan.version, sourceCommit: plan.build.sourceCommit, runId: plan.build.runId, artifactId: plan.build.artifactId, planSha256: digest(planBytes), publicationApproved: plan.publicationApproved, scope: local ? "archive-and-registry" : "archive-registry-and-oidc", packages: plan.packages.length }));
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2), process.env);
}

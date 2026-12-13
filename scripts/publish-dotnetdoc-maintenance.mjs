/** @file @lang zh-CN 依赖波次发布维护归档，并在每波验证 npm 出处、内容及独立安装。 @lang en Publish frozen maintenance archives in dependency waves with npm provenance, byte integrity and clean installation checks after each wave. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validatePlan, verifyArchives, verifyCaller, verifySource } from "./audit-dotnetdoc-maintenance.mjs";

const registry = "https://registry.npmjs.org";
const owner = "mandolin/hia-dotnetdoc";
const workflow = ".github/workflows/npm-trusted-publish.yml";
const repository = "https://github.com/" + owner;
const root = fileURLToPath(new URL("../", import.meta.url));
const hash = (value, algorithm = "sha256", encoding = "hex") => createHash(algorithm).update(value).digest(encoding);

/** @lang zh-CN 单独核验维护者批准的版本、标签、摘要和调度文字。 @lang en Independently require the approved version, tag, byte digest and explicit dispatch confirmation. */
export function authorize(plan, approval, planSha256, confirmation) {
  assert.equal(plan.publicationApproved, false);
  assert.equal(approval.publicationApproved, true);
  assert.equal(approval.planSha256, planSha256);
  assert.equal(approval.version, plan.version);
  assert.equal(approval.tag, plan.tag);
  assert.equal(confirmation, "publish DotNetDoc " + plan.version + " via " + plan.tag);
  const confirmed = approval.confirmedWrites ?? [];
  assert.deepEqual(confirmed, plan.packages.slice(0, confirmed.length).map(item => item.name));
}

/** @lang zh-CN 匿名读取公开 Registry，限制源站、超时及重定向。 @lang en Read public registry bytes anonymously with bounded requests and no redirects. */
async function readRegistry(url, accept = "application/json", attempts = 1) {
  assert.equal(new URL(url).origin, registry);
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(25_000), headers: { Accept: accept, "Cache-Control": "no-cache" } });
    if (response.status === 200) return Buffer.from(await response.arrayBuffer());
    await response.body?.cancel();
    // <lang><zh-CN>只有可延迟传播的出处读取允许重试，权限与内容错误立即失败。</zh-CN><en>Only an eventually visible provenance read is retried; permission and integrity failures stop immediately.</en></lang>
    if (attempt === attempts || ![404, 429, 502, 503, 504].includes(response.status)) {
      assert.equal(response.status, 200, "Registry could not confirm " + new URL(url).pathname);
    }
    await sleep(10_000);
  }
}

/** @lang zh-CN 读取候选或已发布状态。已有版本仅在内容和原标签语义精确匹配时可续跑。 @lang en Read pending or published state; resume an occupied version only when bytes and original tag semantics match. */
export function classify(item, version, metadata) {
  assert.equal(metadata.name, item.name);
  const tags = metadata["dist-tags"];
  assert.equal(tags.next, item.baseline.next);
  assert.equal(metadata.versions[tags.next]?.dist?.integrity, item.baseline.nextIntegrity);
  assert.equal(metadata.versions[item.baseline.latest]?.dist?.integrity, item.baseline.latestIntegrity);
  const published = metadata.versions[version];
  assert.equal(tags.latest, published ? version : item.baseline.latest);
  if (published) {
    assert.equal(published.name, item.name);
    assert.equal(published.version, version);
    assert.equal(published.dist?.integrity, item.integrity);
  }
  return published?.dist;
}

const observe = async (item, version) => classify(item, version, JSON.parse(await readRegistry(registry + "/" + encodeURIComponent(item.name))));

/** @lang zh-CN npm 受理后可能延迟公开，轮询只读状态并等待出处和签名同现。 @lang en npm can expose an accepted write asynchronously; poll read-only until both provenance and signatures are visible. */
async function waitForPublic(item, version) {
  for (let attempt = 0; attempt < 37; attempt++) {
    if (attempt) await sleep(10_000);
    const dist = await observe(item, version);
    if (dist?.attestations?.url && dist.signatures?.length) return dist;
  }
  throw new Error("Registry could not confirm the write and provenance for " + item.name);
}

/** @lang zh-CN 读回确切公开归档和出处，核对发行仓、主线、入口、触发类型与工件摘要。 @lang en Reconcile the exact public tarball and provenance with its repository, default branch, workflow, dispatch and digest. */
async function verifyPublished(item, version, dist, expectedCommit) {
  const file = item.name.split("/")[1] + "-" + version + ".tgz";
  assert.equal(dist.tarball, registry + "/" + item.name + "/-/" + file);
  const tarball = await readRegistry(dist.tarball, "application/octet-stream");
  assert.equal(tarball.length, item.bytes);
  assert.equal(hash(tarball), item.sha256);
  assert.equal("sha512-" + hash(tarball, "sha512", "base64"), item.integrity);
  assert(dist.signatures?.length > 0, "Missing npm registry signature");

  // <lang><zh-CN>校验签署陈述的语义。签名链由每波的 npm audit signatures 校验。</zh-CN><en>Verify signed statement semantics; npm audit signatures verifies the signature chain in each wave.</en></lang>
  const url = new URL(dist.attestations.url);
  assert(url.pathname.startsWith("/-/npm/v1/attestations/") && !url.search && !url.hash);
  const bytes = await readRegistry(url.href, "application/json", 19);
  const entry = JSON.parse(bytes).attestations.find(row => row.predicateType === "https://slsa.dev/provenance/v1");
  const statement = JSON.parse(Buffer.from(entry.bundle.dsseEnvelope.payload, "base64"));
  assert.equal(statement.predicateType, "https://slsa.dev/provenance/v1");
  assert(statement.subject.some(subject => subject.name === "pkg:npm/" + item.name.replace("@", "%40") + "@" + version
    && subject.digest.sha512 === hash(tarball, "sha512")));
  const definition = statement.predicate.buildDefinition;
  assert.deepEqual(definition.externalParameters.workflow, { ref: "refs/heads/main", repository, path: workflow });
  assert.equal(definition.internalParameters.github.event_name, "workflow_dispatch");
  const source = definition.resolvedDependencies.find(input => input.uri === "git+" + repository + "@refs/heads/main")?.digest?.gitCommit;
  assert.match(source, /^[0-9a-f]{40}$/u);
  // <lang><zh-CN>当次写入必须引用本次提交，恢复时允许旧调度的可信提交。</zh-CN><en>A current write must reference this dispatch commit; resumption can retain a trusted earlier dispatch.</en></lang>
  if (expectedCommit) assert.equal(source, expectedCommit);
  const invocation = statement.predicate.runDetails.metadata.invocationId;
  assert.match(invocation, /^https:\/\/github\.com\/mandolin\/hia-dotnetdoc\/actions\/runs\/\d+\/attempts\/\d+$/u);
  return { name: item.name, version, latest: version, next: item.baseline.next, integrity: item.integrity, sha256: item.sha256, attestationSha256: hash(bytes), source, invocation };
}

/** @lang zh-CN 在新目录逐波从公开 npm 安装截至该波的所有包，重算 lock 并验证签名。 @lang en Clean-install all packages through the current wave from public npm, checking lockfile state and signatures. */
function verifyCleanInstall(directory, wave, items, version, configArgs, env) {
  const consumer = path.join(directory, "wave-" + wave);
  mkdirSync(consumer);
  const dependencies = Object.fromEntries(items.map(item => [item.name, version]));
  writeFileSync(path.join(consumer, "package.json"), JSON.stringify({ name: "dotnetdoc-release-consumer-" + wave, private: true, dependencies }));
  const run = (args, stdio = "inherit") => execFileSync("npm", [...args, ...configArgs, "--cache", path.join(consumer, "cache")], { cwd: consumer, env, stdio, timeout: 180_000 });
  const flags = ["--ignore-scripts", "--engine-strict", "--strict-peer-deps", "--no-audit", "--no-fund"];
  run(["install", "--package-lock-only", ...flags]);
  run(["ci", ...flags]);
  const lock = JSON.parse(readFileSync(path.join(consumer, "package-lock.json")));
  const owned = Object.entries(lock.packages).filter(([name]) => name.includes("node_modules/@hia-doc/"));
  assert.equal(owned.length, items.length);
  for (const item of items) {
    const entry = lock.packages["node_modules/" + item.name];
    assert.equal(entry?.version, version);
    assert.equal(entry.integrity, item.integrity);
    const file = item.name.split("/")[1] + "-" + version + ".tgz";
    assert.equal(entry.resolved, registry + "/" + item.name + "/-/" + file);
    const installed = JSON.parse(readFileSync(path.join(consumer, "node_modules", item.name, "package.json")));
    assert.equal(installed.name, item.name);
    assert.equal(installed.version, version);
  }
  run(["audit", "signatures", "--json"]);
  return { wave, installed: items.length, lockSha256: hash(readFileSync(path.join(consumer, "package-lock.json"))), signaturesVerified: true };
}

/** @lang zh-CN 严格按波次推进。每波如有未知或失败状态，在任何后续写入之前停止。 @lang en Proceed in order and stop before later writes on any unresolved state or failed wave. */
async function publish(plan, approval, directory, env, control) {
  const { probeOidc } = await import(pathToFileURL(path.join(control, "scripts/publish-npm-candidate.mjs")));
  const { stablePublishArgs } = await import(pathToFileURL(path.join(control, "scripts/publish-npm-stable.mjs")));
  const userConfig = path.join(directory, "user.npmrc");
  const globalConfig = path.join(directory, "global.npmrc");
  for (const file of [userConfig, globalConfig]) writeFileSync(file, "", { flag: "wx", mode: 0o600 });
  const config = ["--registry=" + registry + "/", "--userconfig", userConfig, "--globalconfig", globalConfig];
  const npmEnv = Object.fromEntries(Object.entries(env).filter(([name]) => !/^(npm_config_|npm_token$|node_auth_token$|gh_token$)/iu.test(name)));
  // <lang><zh-CN>预先校验所有包的授权与阶段位置，再逐波重新核对现有状态。</zh-CN><en>Precheck authority and placement for every package, then refresh observed state before each wave.</en></lang>
  let priorWavesComplete = true;
  for (const wave of plan.waves) {
    let waveComplete = true;
    for (const name of wave) {
      const item = plan.packages.find(pkg => pkg.name === name);
      const dist = approval.confirmedWrites?.includes(name) ? await waitForPublic(item, plan.version) : await observe(item, plan.version);
      if (dist) assert(priorWavesComplete, "A downstream wave is unexpectedly public");
      else {
        waveComplete = false;
        const authority = await probeOidc(name, env);
        assert(authority.verified, "Trusted publisher denied for " + name);
      }
    }
    priorWavesComplete &&= waveComplete;
  }

  const installed = [];
  for (const [index, wave] of plan.waves.entries()) {
    for (const item of installed) assert(await observe(item, plan.version), "An earlier wave is no longer public");
    const receipts = [];
    for (const name of wave) {
      const item = plan.packages.find(pkg => pkg.name === name);
      let dist = approval.confirmedWrites?.includes(name) ? await waitForPublic(item, plan.version) : await observe(item, plan.version);
      const alreadyPublished = Boolean(dist);
      if (!alreadyPublished) {
        const result = spawnSync("npm", stablePublishArgs(path.join(directory, item.file), userConfig, globalConfig), { cwd: directory, env: npmEnv, timeout: 180_000, stdio: "inherit" });
        // <lang><zh-CN>不重试写入。如果结果未知，只轮询匿名状态并在本波对账。</zh-CN><en>Never retry a write; reconcile an uncertain result through anonymous readback in the current wave.</en></lang>
        if (result.status !== 0) console.error("Inspecting registry after an uncertain publish result for " + name);
        console.log(JSON.stringify({ event: "npm-write-returned", name, status: result.status }));
        dist = await waitForPublic(item, plan.version);
      }
      const receipt = await verifyPublished(item, plan.version, dist, alreadyPublished ? undefined : env.GITHUB_SHA);
      console.log(JSON.stringify({ event: "package-verified", wave: index + 1, ...receipt }));
      receipts.push(receipt);
      installed.push(item);
    }
    const verified = verifyCleanInstall(directory, index + 1, installed, plan.version, config, npmEnv);
    console.log(JSON.stringify({ event: "wave-verified", ...verified, receipts }));
  }
  // <lang><zh-CN>全批完成后复查两个标签和同一版本内容，监测后续波次期间的漂移。</zh-CN><en>Read back both tags and version identities again to detect drift during downstream waves.</en></lang>
  for (const item of plan.packages) assert(await observe(item, plan.version));
  console.log(JSON.stringify({ event: "maintenance-published", version: plan.version, packageCount: installed.length, waves: plan.waves.length }));
}

/** @lang zh-CN 正式发布只从已核工作流读取固定工件及单独批准。 @lang en Run stable publication only from the verified workflow using the pinned artifact and independent approval. */
async function main(controlDirectory, env) {
  verifyCaller(env, false);
  const bytes = readFileSync(path.join(root, "release/dotnetdoc-1.0.1.json"));
  assert.equal(hash(bytes), env.DOTNETDOC_PLAN_SHA256);
  const plan = JSON.parse(bytes);
  validatePlan(plan);
  const approval = JSON.parse(readFileSync(path.join(root, "release/dotnetdoc-1.0.1-authorization.json")));
  authorize(plan, approval, hash(bytes), env.DOTNETDOC_CONFIRM_PUBLISH);
  verifySource(plan);
  const control = path.resolve(controlDirectory);
  assert.equal(execFileSync("git", ["rev-parse", "HEAD"], { cwd: control, encoding: "utf8" }).trim(), plan.controlRevision);
  const { getArtifact, zipMember } = await import(pathToFileURL(path.join(control, "scripts/publish-npm-candidate.mjs")));
  const directory = mkdtempSync(path.join(tmpdir(), "dotnetdoc-publish-"));
  try {
    const zip = path.join(directory, "frozen.zip");
    await getArtifact(plan.build, zip, env.GH_TOKEN, plan.build);
    verifyArchives(plan, zip, directory, zipMember);
    await publish(plan, approval, directory, env, control);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length, 3);
  await main(process.argv[2], process.env);
}

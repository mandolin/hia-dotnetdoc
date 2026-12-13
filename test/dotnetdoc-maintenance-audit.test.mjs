/** @file @lang zh-CN 拒绝错批、提前批准及绕过正式可信来源的维护预检。 @lang en Reject the wrong batch, premature approval and bypass of the formal trusted caller. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { validatePlan, verifyCaller } from "../scripts/audit-dotnetdoc-maintenance.mjs";

const plan = JSON.parse(readFileSync(new URL("../release/dotnetdoc-1.0.1.json", import.meta.url)));
const formalCaller = {
  GITHUB_ACTIONS: "true",
  GITHUB_REPOSITORY: "mandolin/hia-dotnetdoc",
  GITHUB_EVENT_NAME: "workflow_dispatch",
  GITHUB_REF: "refs/heads/main",
  GITHUB_WORKFLOW_REF: "mandolin/hia-dotnetdoc/.github/workflows/npm-trusted-publish.yml@refs/heads/main",
};

/** @lang zh-CN 已确认批次保留六个包，预检可以读取该批，不能把标记当成实际批准。 @lang en The pinned batch has six packages; it permits preflight validation without implying publication approval. */
it("accepts the frozen batch and rejects occupied scope or a flipped approval", () => {
  validatePlan(plan);
  assert.throws(() => validatePlan({ ...plan, publicationApproved: true }));
  assert.throws(() => validatePlan({ ...plan, version: "1.0.0" }));
  assert.throws(() => validatePlan({ ...plan, packages: [...plan.packages.slice(0, 5), plan.packages[0]] }));
});

/** @lang zh-CN 同批消费者不可依赖后序包或工作区版本。 @lang en Consumers in the batch cannot depend on later packages or workspace versions. */
it("refuses out-of-order or mixed-version package dependencies", () => {
  const invalid = structuredClone(plan);
  invalid.packages[0].dependencies[plan.packages[1].name] = plan.version;
  assert.throws(() => validatePlan(invalid), /Dependency must precede/u);
  invalid.packages[0].dependencies[plan.packages[1].name] = "workspace:*";
  assert.throws(() => validatePlan(invalid));
});

/** @lang zh-CN 只允许默认分支实际调度进入 OIDC，并禁止托管流程退化为本地核验。 @lang en Require a real default-branch dispatch for OIDC and prevent hosted checks from falling back to local-only validation. */
it("refuses a push, a different workflow, a non-default branch or hosted local mode", () => {
  verifyCaller(formalCaller, false);
  assert.throws(() => verifyCaller({ ...formalCaller, GITHUB_EVENT_NAME: "push" }, false));
  assert.throws(() => verifyCaller({ ...formalCaller, GITHUB_WORKFLOW_REF: formalCaller.GITHUB_WORKFLOW_REF.replace("npm-trusted-publish", "ci") }, false));
  assert.throws(() => verifyCaller({ ...formalCaller, GITHUB_REF: "refs/heads/maintenance" }, false));
  assert.throws(() => verifyCaller(formalCaller, true));
});

/** @lang zh-CN 现有 1.0.0 正式流程和候选模式继续走自己的固定发布控制。 @lang en The existing 1.0.0 stable and candidate modes continue to use their own pinned controls. */
it("keeps maintenance audit and publication steps separately gated", () => {
  const workflow = readFileSync(new URL("../.github/workflows/npm-trusted-publish.yml", import.meta.url), "utf8");
  const [original, maintenance] = workflow.split("\n  maintenance:");
  assert.match(original, /publish-npm-stable\.yml@dabd25c31ccc8b07e9a6fb18065bc676d99bd6cb/u);
  assert.match(original, /publish-npm-candidate\.yml@92cc4eed219e2f7e846f91f3e6674f4b79233eb8/u);
  assert.match(maintenance, /inputs.operation == 'maintenance-audit'/u);
  assert.match(maintenance, /node scripts\/audit-dotnetdoc-maintenance\.mjs/u);
  assert.match(maintenance, /if: inputs.operation == 'maintenance-publish'[\s\S]*?node scripts\/publish-dotnetdoc-maintenance\.mjs/u);
  assert.doesNotMatch(workflow, /run:\s*npm publish/u);
});

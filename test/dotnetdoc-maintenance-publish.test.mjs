/** @file @lang zh-CN 验证维护发行审批与恢复条件，所有夹具均为纯数据。 @lang en Check maintenance authorization and resumption conditions using inert data fixtures. */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import { authorize, classify } from "../scripts/publish-dotnetdoc-maintenance.mjs";

const bytes = readFileSync(new URL("../release/dotnetdoc-1.0.1.json", import.meta.url));
const plan = JSON.parse(bytes);
const approval = JSON.parse(readFileSync(new URL("../release/dotnetdoc-1.0.1-authorization.json", import.meta.url)));
const digest = createHash("sha256").update(bytes).digest("hex");
const confirmation = "publish DotNetDoc 1.0.1 via latest";
const item = plan.packages[0];

/** @lang zh-CN 正式写入需固定摘要的独立授权和精确调度确认。 @lang en Require a digest-bound approval and exact dispatch confirmation for any write. */
it("requires the bound approval and an exact confirmation", () => {
  assert.throws(() => authorize(plan, approval, digest, confirmation));
  const approvedFixture = { ...approval, publicationApproved: true };
  authorize(plan, approvedFixture, digest, confirmation);
  assert.throws(() => authorize(plan, { ...approval, publicationApproved: false }, digest, confirmation));
  assert.throws(() => authorize(plan, approvedFixture, "0".repeat(64), confirmation));
  assert.throws(() => authorize(plan, approvedFixture, digest, "publish via next"));
});
/** @lang zh-CN 任何目标冲突或历史标签、摘要漂移都会停止续跑。 @lang en Any occupied version mismatch or baseline drift prevents resuming. */
it("reconciles only the exact published package and original next tag", () => {
  const data = {
    name: item.name,
    "dist-tags": { latest: item.baseline.latest, next: item.baseline.next },
    versions: {
      [item.baseline.latest]: { dist: { integrity: item.baseline.latestIntegrity } },
      [item.baseline.next]: { dist: { integrity: item.baseline.nextIntegrity } },
    },
  };
  assert.equal(classify(item, plan.version, data), undefined);
  const dist = { integrity: item.integrity };
  data.versions[plan.version] = { name: item.name, version: plan.version, dist };
  assert.throws(() => classify(item, plan.version, data));
  data["dist-tags"].latest = plan.version;
  assert.equal(classify(item, plan.version, data), dist);
  dist.integrity = item.baseline.latestIntegrity;
  assert.throws(() => classify(item, plan.version, data));
  dist.integrity = item.integrity;
  data["dist-tags"].next = plan.version;
  assert.throws(() => classify(item, plan.version, data));
});

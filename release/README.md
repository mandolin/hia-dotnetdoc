# DotNetDoc 1.0.1 maintenance preflight

本批预检绑定六份已验 npm 归档和两个现有分发标签的基线。从默认分支显式调度既有 `npm-trusted-publish.yml`，选择 `maintenance-audit`。工作流读取原托管 ZIP 并核逐包摘要，重核 Registry 的版本空位与标签，再用同一可信身份逐包验证 OIDC。当前发行计划保留 `publicationApproved: false`。

This preflight binds the six verified npm tarballs and both existing distribution-tag baselines. Dispatch `npm-trusted-publish.yml` from the default branch with `maintenance-audit` to verify the original hosted ZIP, each tarball, current registry tags and per-package OIDC grants. Publication remains locked in the plan.

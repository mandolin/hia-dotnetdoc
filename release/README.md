# DotNetDoc 1.0.1 maintenance preflight

本批预检绑定六份已验 npm 归档和两个现有分发标签的基线。从默认分支显式调度既有 `npm-trusted-publish.yml`，选择 `maintenance-audit`。工作流读取原托管 ZIP 并核逐包摘要，重核 Registry 的版本空位与标签，再用同一可信身份逐包验证 OIDC。基础计划固定原始归档，另由本批批准清单与正式调度一起限定写入。

This preflight binds the six verified npm tarballs and both existing distribution-tag baselines. Dispatch `npm-trusted-publish.yml` from the default branch with `maintenance-audit` to verify the original hosted ZIP, each tarball, current registry tags and per-package OIDC grants. The immutable input plan is paired with a separate release authorization.

选择 maintenance-publish 时，先核原归档与当前标签，再逐波更新 latest。逐波公开字节、出处、签名和干净安装全部通过后才会继续。

The authorized maintenance-publish entry updates latest in dependency order. Each wave must pass public byte and provenance checks, a clean install and cryptographic signature verification before any later writes.

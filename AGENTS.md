# 工作台源码同步

每次发布工作台更新时，记录 Sites 发布成功的完整提交 SHA，并运行 `bash scripts/sync-github.sh <SHA>`。以脚本核对的 GitHub main 提交为同步结果。GitHub 暂时不可用时，分别报告站点发布与源码同步状态；恢复后用相同提交重试，若已有更新版本则同步最新发布的提交。公开源码镜像为 `Rexhu002/flux-demand`，仓库名记录于 `.github/mirror-repository`。新检出直接使用该目标。

同步使用提交中的源码和数据库迁移定义。数据库实例、业务备份、环境凭据和构建产物保留在部署环境。

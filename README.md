# @oh-my-tool/mysql

独立 MySQL 能力扩展仓库（Oh My Tool）。

- 只读：`mysql.query` / `mysql.schema` / `mysql.explain`
- 契约：`omt.manifest.json` 声明 `sdkVersion`，Core 安装/发现时做 SDK 版本兼容校验。
- 依赖：`@oh-my-tool/sdk`。独立开发时先 `bun link`（或从 npm 安装该版本）。
- 测试：`bun test`（handler 逻辑，注入 mock client）。

## 本地联调

```sh
# 在 oh-my-tool 仓库的 packages/sdk 下
bun link
# 在本仓库
bun link @oh-my-tool/sdk  # 建立本地链接，无需 bun install
bun test
```

## 安装进 Core

```sh
omt extension install <本仓库路径>
```
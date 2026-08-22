# @oh-my-tool/mysql

独立 MySQL 能力扩展仓库（Oh My Tool）。

- 只读：`mysql.query` / `mysql.schema` / `mysql.explain`
- 契约：`omt.manifest.json` 声明 `sdkVersion`，Core 安装/发现时做 SDK 版本兼容校验。
- 依赖：`@oh-my-tool/sdk`。独立开发时先 `bun link`（或从 npm 安装该版本）。
- 测试：`bun test`（handler 逻辑，注入 mock client）。

## 配置

配置文件位于 `%USERPROFILE%\\.oh-my-tool\\config.toml`（Linux/macOS 为 `~/.oh-my-tool/config.toml`）。

```toml
[extensions.mysql.connections.local]
environment = "local"
host = "127.0.0.1"
port = 3306
database = "ohmytool_test"
username = "root"
secret = "mysql:local"
tls = true
```

`secret` 只保存密钥名称，不保存密码。设置密码：

```powershell
"your-password" | ohmytool secret set mysql:local
```

`mysql.query`、`mysql.schema` 和 `mysql.explain` 都只接受已配置的 `connection` 名称。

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
ohmytool extension install <本仓库路径>
```

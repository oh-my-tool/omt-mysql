# @oh-my-tool/mysql

独立 MySQL 能力扩展仓库（Oh My Tool）。

- 只读：`mysql.query` / `mysql.schema` / `mysql.explain`
- 契约：`omt.manifest.json` 声明 `sdkVersion`，Core 安装/发现时做 SDK 版本兼容校验。
- 依赖：`@oh-my-tool/sdk`；发布包会将运行时 bundle 自包含，无需在 Core 的扩展目录中额外安装 SDK。
- 测试：`npm test`（handler 逻辑，注入 mock client）。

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
npm install
npm test
```

## 安装进 Core

```sh
npm install @oh-my-tool/mysql
ohmytool extension install ./node_modules/@oh-my-tool/mysql
```

## 发布

发布由 GitHub Actions 的 npm Trusted Publisher 完成。创建并推送与 `package.json`、`omt.manifest.json` 一致的版本 tag 即可：

```sh
npm run version:release -- 0.2.1
npm install
npm run check
git add -A && git commit -m "release: v0.2.1"
git push origin main
git tag -a v0.2.1 -m "release: v0.2.1"
git push origin v0.2.1
```

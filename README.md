# @oh-my-tool/mysql

独立 MySQL 能力扩展仓库（Oh My Tool）。

- 只读：`mysql.instances` / `mysql.ping` / `mysql.query` / `mysql.schema` / `mysql.explain`；写入：`mysql.execute`。
- 契约：`omt.manifest.json` 声明 `sdkVersion`，Core 安装/发现时做 SDK 版本兼容校验。
- 依赖：`@oh-my-tool/sdk`；发布包会将运行时 bundle 自包含，无需在 Core 的扩展目录中额外安装 SDK。
- 测试：`npm test`（handler 逻辑，注入 mock client）。

## 配置

配置文件位于 `%USERPROFILE%\\.oh-my-tool\\config.toml`（Linux/macOS 为 `~/.oh-my-tool/config.toml`）。

```toml
[extensions.mysql.connections.local]
environment = "local"

[extensions.mysql.connections.local.settings]
host = "127.0.0.1"
port = 3306
database = "ohmytool_test"
username = "root"
tls = true

[extensions.mysql.connections.local.secrets]
password = "mysql:local"
```

`secrets.password` 只保存密钥引用，不保存密码。设置密码：

```powershell
"your-password" | ohmytool secret set mysql:local
```

`mysql.query`、`mysql.schema` 和 `mysql.explain` 都只接受已配置的 `connection` 名称。

`mysql.instances` 不需要连接名，会列出当前配置的实例（不连接 MySQL，也不显示 secret 名称）。

`mysql.ping` 检查连接和认证；query、schema、explain 默认最多返回 100 行，
可传 `maxRows`（上限 1000）和 `timeoutMs`（上限 30000）。超出限制时返回
`truncated: true`。

```sh
ohmytool run mysql.instances
ohmytool run mysql.instances --json
ohmytool run mysql.ping connection=iot-test
ohmytool run mysql.query connection=iot-test sql="SELECT id, name, age FROM users"
ohmytool run mysql.query connection=iot-test sql="SELECT id, name, age FROM users" --json
```

`run` 默认以行数组输出查询结果：第一行是列名，后续行是数据；增加 `--json` 可输出机器可解析的 JSON，也支持 `--format=text|json|table|csv`。
## 写入

`mysql.execute` 默认禁用；仅允许显式标记为 `local` 或 `test` 的连接启用。生产数据库变更必须使用现有审批流程。

```toml
[extensions.mysql.connections.local.settings]
allowWrites = true
skipDangerousConfirmation = false
```

`allowWrites` 默认为 `false`；`skipDangerousConfirmation` 默认为 `false`。普通插入和可识别的简单结构新增无需确认；更新、删除、覆盖式写入及危险结构变更需要二阶段确认。首次调用不会执行 SQL，而是在 `data` 返回 `status: "confirmation_required"`、`confirmationToken`、`expiresAt`，以及供用户审核的 `connection`、`environment`、`sql`、`params` 和 `risk`。客户端/Agent 应向用户清楚展示这些请求细节，再由用户通过 OMP ask、其他平台 UI 或人工方式决定是否继续；扩展只验证后续请求是否与原请求一致，无法证明或验证是否真的有人批准。

用户批准后，二次调用需原样重复请求，并附上首次返回的 `confirmationToken`。令牌单次有效、5 分钟过期，并绑定 connection、environment、SQL、params、目标连接设置及 timeout；请求被修改、令牌过期或重放都会拒绝执行。确认令牌不保存 SQL 或参数明文。设置 `skipDangerousConfirmation = true` 可跳过二阶段确认，但不会绕过写入授权或数据库账号权限。

```json
{
  "connection": "local",
  "sql": "DELETE FROM example WHERE id = ?",
  "params": [42],
  "confirmationToken": "<首次调用返回的 token>"
}
```

```sh
echo '{"connection":"local","sql":"INSERT INTO example (id) VALUES (?)","params":[42]}' | ohmytool run mysql.execute --stdin --json
```

仅支持单条可安全分类的语句；无法识别的语句会被拒绝。写入超时或连接中断时，数据库可能已经执行，不要自动重试，先检查实际状态。扩展不提供持久化审计日志。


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

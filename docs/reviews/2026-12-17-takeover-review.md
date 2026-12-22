# 接手审阅报告（2026-12-17）

> 审阅对象：`main` @ `e97e08e`（030 Nocturne 完成之后）。
> 范围：`internal/` 全部包、`cmd/nexus`、`migrations/`、`deploy/`、`web/src`。
> 本报告**只记录问题，未改任何代码**。每条带编号，审阅时可直接按编号批注。

## 处置状态（032 轮更新，033 续）

**本报告是对 `main`（`e97e08e`）做的。** 之后发现已发布的 v0.18.0 在未合并的
`031-selective-field-inheritance` 分支上，032 以它为基线（决策 233）。各条在 v0.18.0 上重新核对后的处置：

| 条目 | 处置 |
|---|---|
| D-1、D-2、D-3、D-4、D-7、D-9（盲区部分） | **031 已修**（复现测试在 v0.18.0 上重跑为绿） |
| D-5 数值指数形式 | 032 修复（决策 243）；顺带修 `/rows` 与打印把 100 显示成 1、导出写成指数形式；迁移 025 改写存量 |
| D-6、F-2 状态/持有方不存在 | 032 修复（决策 242）；持有方删除竞态同修 |
| D-8 绑定移动时唯一 scope | 未单独处理；端到端场景每次结束跑的 `verify` 会比对 scope，尚未发现问题 |
| D-9 verify 漏查状态/持有方 | 032 修复（决策 249） |
| D-10 | 032 修复（决策 246）；参数个数**只拒绝少给的**，理由见 `docs/rules/expr.md` |
| S-1、S-2 | 032 修复（决策 234，开发者选「只有管理员能动管理员」） |
| S-3、S-4、S-5 | 032 修复（决策 235、236、237） |
| S-6a–e | 032 修复（决策 238、239）；另修来源 IP 可被 `X-Forwarded-For` 伪造 |
| F-1、F-3、F-4、F-5、F-7a、F-7c | 032 修复（决策 244、245、240、242、—、—） |
| F-6 | 部分写入已修（决策 247）；审计与改动同事务**未做** |
| F-7b、F-7d–g | 未做 |
| 开发者报告的「解绑后删不掉字段」 | 032 修后端（决策 241）；**033 阶段 1 接上界面**（决策 252），实机走通 |
| W-1、W-2、W-3、W-4、W-9 | 033 阶段 2 修复（决策 254、255），实机核对 |
| W-5、W-6、W-7、W-8、W-10、W-11、W-12、W-13 | 033 阶段 0、4、5 修复，每项先提交失败测试（W-5 行可聚焦；W-6 错误页；W-7 保存失败留在对话框；W-8 非 JSON 与断网；W-10 语言回弹；W-11 半成功后刷新；W-12 无障碍标签；W-13 登录页只认代码，服务端改为带代码重定向） |
| C-1 | 033 修复：`lib/notify.ts`；资产列表、设备页、各元数据编辑器与页面的写操作成功都有 toast；失败留在发生处（字段旁、对话框内、页面提示） |
| C-2 | 033 修复：类别树缩进改为逐层占位，分布条改用 `Progress`；源码扫描守住「`components/ui` 以外无内联 `style`」 |
| C-4 | 033 修复：`ConfirmDialog` 改用 `Field` |
| C-3 丢弃 error | 032 修复（全仓库非测试代码已无 `_` 丢弃 error） |
| O-1、O-2 | 032 修复 |
| O-3–O-6 | 未做（O-5：CI 仍对空库跑 verify） |
| 开发者报告的缺陷（解绑后仍无法删除计算字段） | 032 修复（决策 241） |

## 0. 怎么读这份报告

**核实程度**（每条都标了，请按此决定信任度）：

| 标记 | 含义 |
|---|---|
| **复现** | 在仓库的临时副本里写测试跑出来过（副本在 scratchpad，不在仓库内） |
| **核对** | 逐行读过代码路径，确认成立，但没跑 |
| **阅读** | 审阅时读代码得出，尚未二次核对；修之前应先写失败测试确认 |

**严重度**：严重 = 静默损坏数据；高 = 越权或功能结果错误且无提示；中 = 有可见错误或特定条件下出错；低 = 体验、文案、健壮性。

## 1. 现状与门禁

| 门禁 | 结果 | 备注 |
|---|---|---|
| 1. `gofmt -l` / `go vet` | ✅ | |
| 1. `golangci-lint run` | ⚠️ 未跑 | 本机未安装，只有 CI 在跑 |
| 2. `tsc --noEmit` / ESLint | ✅ 零错误 | |
| 3. `go test ./...` | ✅ 全过 | 核心管线（schema+asset+compute）合并覆盖率 **80.9%**，余量很小；`schema` 单包 79.7% |
| 4. `vitest run --maxWorkers=4` | ✅ 528/528 | `signInPermissions.test.tsx` 有一条 setState-in-render 警告 |
| 5. `nexus verify` | ✅ | **跑在空库上（0 条资产）**，几乎不构成验证；且见 D-9，verify 自身有盲区 |
| 6. 自定义组件 | ✅ | `components/custom/` 为空 |
| 7. 语言规范 | ✅ | |
| 首屏 chunk | ✅ | gzip 198KB，预算 512KB |

**注意**：干净检出后若没先构建前端，`cmd/nexus` 编译失败（`web/embed.go` 找不到 `dist`）。这是已知的（CI 先 build），不算问题，记在这里免得下一个人误判。

030 的 79 个任务全部打勾，走查截图齐全，**当前没有进行中的工作**。

---

## 2. 数据正确性（D）

**D-1 至 D-4 是同一个根因**：v6 决策 71 之后，字段 key 只需**在一条类别链内**唯一，
但以下几处仍然**只按 key** 定位字段，或**只看 `category_fields`**、漏掉型号/厂商绑定。
建议作为一族一起修，并补一条「两条链各有同名 key」的综合测试。

### D-1 删除字段会清空其他类别里同 key 字段的值 —— 严重 · 复现

- 位置：`internal/schema/field_store.go:486`（`deleteFieldTx`）
- 问题：`UPDATE assets SET attrs = json_remove(attrs, '$.' || key)` 作用于**全表**。
  前置守卫 `AssetsUsing`（`refcheck.go:228`）只检查**本字段**的绑定路径；字段没有绑定时直接放行。
- 场景：「路由器」有填了值的 `firmware`；另一个同 key 的 `firmware` 绑在「交换机」上且无值。
  删交换机那个 → 所有路由器的 `firmware` 被清空。不写事件、不升版本号，`asset_unique_values` 残留。
- 另：守卫的读在写事务之外，读完到删除之间新存的值也会被清掉。

### D-2 重算忽略型号/厂商绑定的字段 —— 高 · 复现

- 位置：`internal/asset/recompute.go:310`（`schema.Resolve` 只走类别链），`:431`、`:438`
- 问题：应使用 `FieldsForAsset`。重算时被改动的设备，其型号/厂商绑定字段不在
  `uniqueValues`/`searchValues` 里，`syncUniqueValues`/`syncSearchValues` 随之把这些行归档或删除。
- 场景：唯一字段 `svctag` 绑在厂商 Dell 上；重算 `sn` 模板后，第二台 Dell 可以存入相同服务标签。
- 同根因：绑在型号/厂商上的**计算字段永远不被重算**（`categoriesBinding` 只读 `category_fields`，返回「影响 0 台」）。
- `verify` 发现不了，见 D-9。

### D-3 依赖检查在同名 key 下读错字段定义 —— 高 · 复现

- 位置：`internal/schema/binding.go:384`（`loadLibrary` 以 key 为键建 map，后读覆盖先读）
- 影响：`checkBindDeps`、`checkUnbindSafe` 沿错误的定义追依赖。
- 场景：在「交换机」新建文本字段 `sn` 后，可以从「路由器」解绑 `mac`，
  尽管路由器的 `sn` 表达式读它 → 此后每台路由器保存都失败。

### D-4 切换「可搜索」会重建所有同 key 字段的索引 —— 高 · 复现

- 位置：`internal/schema/field_store.go:531`（`reindexField` 按 `field_key` 全表删、全表插）
- 场景：路由器的 `loc` 可搜索、交换机的 `loc` 不可搜索。把交换机的打开再关掉 → 路由器的位置搜不到了。
  打开时还会把其他类别/孤儿值按该 key 索引进去。

### D-5 一百万及以上的数值以指数形式写入唯一值与搜索索引 —— 中 · 复现

- 位置：`internal/asset/persist.go:96`、`:293`（`fmt.Sprintf("%v", float64)`）
- 场景：`4500012345` 被存成 `"4.500012345e+09"`，按原数字搜索/扫码找不到。
  `reindexField` 走 `json_extract` 写的是 `"4500012345"`，同一个值两种拼法；`verify` 的陈旧值检查会对每个这样的值报漂移。

### D-6 创建资产不校验状态与持有方 —— 中 · 复现

- 位置：`internal/asset/pipeline.go:460`（`ValidateTransition` 只在有前一版本时才跑；`Prepare` 中没有检查）
- 场景：`POST /assets` 带 `status:"bogus"`、`holder_type:"nope"`、`holder_id:"missing"` 返回 201。
  之后这台设备的任何流转都失败（未知状态），也不出现在持有方计数和删除守卫里。
- `assets.status`、`holder_*` 没有外键（`holder_id` 可能指实体或用户，外键覆盖不了两者，见 Q-5）。

### D-7 重算可能覆盖并发编辑；跨子树非原子 —— 中 · 阅读

- 位置：`internal/asset/recompute.go:366`、`:391`；`RecomputeField` `:184–190`
- 问题：计划在写事务之外从读池构建；写回是不带版本检查的 `UPDATE … WHERE id = ?`，整体替换 `attrs` 与唯一值。
  用户在重算期间保存的内容会被静默覆盖（用户收到 200，版本号照涨）。
- 每个子树单独提交：后面的子树撞号时，前面的已经提交 —— 正是代码注释说要避免的「改了一半」。

### D-8 绑定移动时唯一值的 scope 不迁移 —— 中 · 阅读

- 绑定/解绑都不动 `asset_unique_values`。唯一字段从子类别解绑、改绑到父类别后，
  老行保留旧 scope，新保存按新 scope 探测 → 可存入重复值，老资产下次编辑时失败。
  `verify` 只比值不比 scope。

### D-9 `verify` 的盲区与误报 —— 中 · 阅读

- 「缺失唯一值」检查只 join `category_fields`（`cmd/nexus/verify.go:96`），型号/厂商绑定的唯一字段不在检查范围（D-2 因此漏网）。
- 不检测持有方不存在的资产（D-6、F-2）。
- `verifyKeyConflicts`（`verify.go:248`）按 key 跨全部绑定分组，会把**合法**配置（两条链、两个型号同名 key）报为冲突。

### D-10 其他（低 · 阅读）

- `NaN`/`Inf` 通过数值校验与 min/max，在 `MarshalJSONMap` 处失败 → 500 而非字段错误（`internal/asset/validate.go:134` 附近）。
- 表达式函数不检查参数个数：`pad(attrs.x)` 能过 `Parse`，之后每次保存运行时报 index out of range（expr 会 recover，不崩溃）（`internal/compute/funcs.go:296–309`）。
- 表达式无内存上限：`repeat`、`pad(x, 1e9)` 可无界分配（仅管理员能写表达式）。
- 表达式能读整个 `attrs`（如 `str(attrs)`），不计入依赖。

---

## 3. 权限与安全（S）

### S-1 只有 `user.manage` 就能建出管理员账号 —— 高 · 核对

- 位置：`internal/httpapi/handlers_users.go:49`（`createUser` 只检查角色存在）
- 问题：013 规定绑定角色归 `role.manage`；`PATCH /users/:id/role` 确实要 `role.manage`，但建账号是第二条绑定角色的路，没检查。
- 场景：仅有 `user.manage` 的人 `POST /api/users {"role_id":"role-admin", …}`，用新账号登录即为管理员。

### S-2 只有 `user.manage` 就能重置管理员的密码 —— 高 · 核对

- 位置：`internal/httpapi/handlers_users.go:131–170`（`resetPassword` 不看目标是谁）
- 场景：重置初始管理员的密码后以其身份登录；副作用是真管理员的会话被吊销。
  同理 `PATCH /users/:id {"disable":true}` 可停用除最后一个之外的任何管理员。
- **S-1 + S-2 合起来：`user.manage` 实际等于管理员。** 是否修、怎么修取决于 Q-1。

### S-3 重置密码不吊销 API 密钥 —— 中高 · 阅读

- 位置：`internal/auth/store.go`（`ResetPassword`）、`internal/auth/middleware.go:115`（版本号只对 JWT 检查）
- 问题：`POST /api-keys` 不需要权限，`days: 0` 即永不过期；管理员没有接口列出或吊销他人的密钥（`Keys.Revoke` 只认所有者）。
- 场景：拿到 15 分钟访问令牌的人先铸一把永久密钥；管理员按决策 94 重置密码，密钥照常可用。只剩停用整个账号一条路。

### S-4 OIDC 关联后不再比对 subject —— 中 · 核对

- 位置：`internal/auth/oidc.go:126–139`（`UpsertUser`：`OIDCSubject != ""` 时直接返回账号）
- 场景：bob@corp（subject A，管理员）离职，Workspace 把该地址给新员工（subject B）。
  新员工登录即拿到前任的账号与角色 —— 而 `LinkOIDC` 的注释说 subject 正是为了防这件事。

### S-5 刷新令牌轮换存在竞态 —— 中低 · 核对

- 位置：`internal/auth/session.go:114`（读在事务外，经 `ReadDB()`）；退役的 `UPDATE … WHERE id = ?` 无 `AND revoked_at IS NULL`，也不检查影响行数
- 场景：窃取者与真用户几乎同时用同一令牌刷新，双方都拿到有效子令牌，家族不被吊销 —— 重放检测只在请求串行时有效。

### S-6 其他（低）

| # | 问题 | 位置 | 核实 |
|---|---|---|---|
| S-6a | 登录无频率限制；未知邮箱/OIDC 账号不走 bcrypt，响应时间暴露本地账号是否存在 | `handlers_auth.go:29–35` | 阅读 |
| S-6b | OIDC state cookie 用 `c.Request.TLS != nil`，反代后永远不带 `Secure`（刷新 cookie 用的 `isTLS(c)` 是对的） | `handlers_oidc.go:34`、`:50` | 核对 |
| S-6c | 无 CSP / `X-Frame-Options` / `nosniff`；访问令牌在 localStorage，一处 XSS 即可整号接管（含 S-3 的永久密钥） | 全局 | 阅读 |
| S-6d | 登录 CSRF：`ShouldBindJSON` 不校验 Content-Type，跨站 `text/plain` 表单可把受害者浏览器登入攻击者账号 | `handlers_auth.go` | 阅读 |
| S-6e | 上传大小在 gin 解析完整个 multipart 后才检查，无 `MaxBytesReader`；`f.Read` 应为 `io.ReadFull`；`Router().Run` 无服务器超时 | `handlers_importexport.go:78–101` | 阅读 |

---

## 4. 功能错误 —— 后端（F）

### F-1 导出、勾选导出、打印都静默只出 200 行 —— 高 · 复现

- 位置：`internal/importer/export.go:43`（`Limit = exportLimit` 即 10000）被 `internal/asset/query.go:99`（`maxLimit = 200`）截断；
  `export_many.go:37`（`Limit: len(ids)`）、`handlers_print.go:62`、`:347` 同样
- 场景：250 台设备的类别导出 200 行，盘点文件短了且无任何提示；勾 300 台打印只打 200 台，预演计数也说 200。
- 怎么修取决于 Q-2。

### F-2 流转接受不存在的持有方与任意持有方类型 —— 高 · 复现

- 位置：`internal/httpapi/handlers_transfers.go:63–64` 原样传入；`internal/transfer/transfer.go:177`（`applyOne`）不校验；`edit.go:396` 同
- 场景：`{"to_holder_type":"banana","to_holder_id":"does-not-exist"}` 成功，资产指向虚空。
  `holder/refcheck.go:40–42` 的注释已承认「那条路上没有检查目标是否存在」。
- 相关竞态：`holder.Delete`（`holder/store.go:258–276`）在读池计数、另开事务删除，中间落地的流转会让设备挂在已删除的持有方上。

### F-3 导入按名字匹配持有方，重名时静默挑一个 —— 中高 · 复现

- 位置：`internal/importer/resolve.go:91`（`holdersByName[name] = e`，后者覆盖前者）
- 场景：两个公司下各有一个「机房」（`UNIQUE(type, name, parent_id)` 允许；顶层同名也允许，因为 NULL parent 互不相等），
  预览返回 OK 无警告。型号已有 `ambiguousModels` 处理，持有方应照办。另见 Q-3。

### F-4 CSV 导出公式注入 —— 中 · 复现

- 位置：`internal/importer/export.go:243–265`
- 场景：备注写 `=HYPERLINK(...)`，同事用 Excel 打开导出文件时执行。修法：以 `= + - @ \t \r` 开头的单元格前缀 `'`。

### F-5 非法状态流转显示「服务器内部错误」 —— 中 · 复现

- 位置：`model.ValidateTransition` 返回无目录 key 的 `fmt.Errorf`，`failTransfer` → `userText` 回落到 `KeyInternal`
- 实测：报废设备出库返回 `{"code":"illegal_transition","message":"服务器内部错误", …}`，用户不知道原因。
- 另：`isTransitionError`（`handlers_transfers.go:288`）靠匹配英文子串判断，任何含 "not allowed" 的错误都会被当成非法流转。

### F-6 审计写在改动事务之外；部分路径「改了却没审计」 —— 中 · 阅读

- `audit.Record`（`internal/audit/audit.go:88`）在改动提交后另开事务。客户端断开/上下文取消时：改动已生效、无审计行、响应 500。
- `patchHolder`（`handlers_metadata.go:533` 起）：带 `is_default_stock:true` 但无 `holder.default_stock` 权限时，改名先存进去，再返回 403，不写审计。
- `patchUser`（`handlers_users.go:74` 起）：`disable` 成功后改名因空名失败，同样无审计。
- 是否改为同事务见 Q-4。

### F-7 其他（低）

| # | 问题 | 位置 | 核实 |
|---|---|---|---|
| F-7a | 英文请求的导入预览拿到中文型号错误（`err.Error()` 永远是 zh；隔壁持有方分支用的 `i18n.Text` 是对的） | `importer/preview.go:184` | 复现 |
| F-7b | 新建/改名持有方撞名返回 500（UNIQUE 违反没映射成拒绝） | `httpapi/errors.go` | 阅读 |
| F-7c | 建用户时密码过短/邮箱重复显示「服务器错误」（`HashPassword` 返回裸 `fmt.Errorf`，UNIQUE 未映射） | `handlers_users.go:53–56`、`auth/local.go:12` | 阅读 |
| F-7d | 导入不校验 `utf8.Valid`：GBK 的 Excel CSV 报「找不到持有方」，或其他列存成乱码 | `importer` parse | 阅读 |
| F-7e | `encoding/csv` 跳过空行，`line: i + 3` 在空行之后错位；应用 `cr.FieldPos` | `importer/preview.go:270` | 阅读 |
| F-7f | `RFC3339Nano` 会去掉尾零，字符串比较时 `…:00Z` 与 `…:00.5Z` 顺序错；`transfer.List` 直接拿原始 `from/to` 与 UTC 串比较，`+08:00` 或纯日期会错 | `store` TimeFormat、`transfer.List` | 阅读 |
| F-7g | 打印客户端把 id 未转义拼进 URL 路径（主机固定，非 SSRF）；打印服务返回非 JSON 错误时给用户英文 | `printing/client.go:105`、`:202`、`:259` | 阅读 |

---

## 5. 功能错误 —— 前端（W）

### W-1 扫码精确命中后，「后退」回不到列表 —— 高 · 核对

- 位置：`web/src/routes/Assets.tsx:342–346`
- 问题：`exact_match_id` 触发 `navigate`（push）。后退回到 `/assets?q=SN…`，缓存（30s）里仍带 `exact_match_id`，effect 再次跳走。
- 修法方向：`replace: true`，或只在本次搜索提交后跳一次。

### W-2 地址栏里的页码在首次加载时被清零 —— 高 · 核对

- 位置：`web/src/routes/Assets.tsx:232–234`；`Audit.tsx:139`、`features/common/useListQuery.ts:71` 同
- 问题：`useEffect(() => setPage(0), [filterKey, pageSize])` 在挂载时也执行。
- 场景：第 3 页点进设备再「返回列表」，落在第 1 页；首次请求还先取了错误的页。
  `TransferAudit.tsx` 在事件处理里重置页码，是正确写法。

### W-3 至 W-6（中）

| # | 问题 | 位置 | 核实 |
|---|---|---|---|
| W-3 | 导入成功后不 `invalidateQueries`，列表与概览计数最长 30s 内是旧的（且关闭了窗口聚焦重取） | `features/import/ImportDialog.tsx:188–194` | 核对（文件内无 invalidate） |
| W-4 | 地址 → 页面状态只在首次加载时同步。在 `/assets?status=x` 点侧栏「资产」，effect 把 `status=x` 写回去，清不掉筛选，还多一条历史 | `Assets.tsx:251–256`；`Audit.tsx`、`useListQuery.ts` 同 | 阅读 |
| W-5 | 用户、角色、状态、审计四张表的行只能鼠标操作（不可聚焦），键盘用户无法编辑/删除/看前后对比 —— 违反章程「键盘可达」 | `features/metadata/CrudPage.tsx:298–302`、`routes/Audit.tsx:376` | 阅读 |
| W-6 | 没有 `errorElement`，也没有 `path: "*"`。未知地址或**重新部署后旧 chunk 失效**时，显示 React Router 自带的英文 "Unexpected Application Error" | `routes/router.tsx` | 核对 |

### W-7 至 W-12（低）

| # | 问题 | 位置 | 核实 |
|---|---|---|---|
| W-7 | 保存设备时网络错误无任何提示（`onError` 只处理 `ApiError`） | `routes/AssetDetail.tsx:181–194` | 阅读 |
| W-8 | `JSON.parse` 未保护：反代返回 HTML 502 时，错误态把 `Unexpected token '<'…` 原样给用户看 | `lib/api.ts:175` + `StateBoundary.tsx:70` | 核对 |
| W-9 | 「全选匹配项」逐页拉取只有 `try/finally` 没有 `catch`：失败成为未处理的 rejection；中途改筛选，旧结果仍被应用 | `features/assets/SelectAllBanner.tsx:48–66` | 核对 |
| W-10 | 切换语言可能被弹回（`GET /me` 先于 `PATCH /me {lang}` 返回时，`usePreferences` 又切回旧语言） | `SettingsDialog.tsx:129–135`、`useLanguage.tsx:33`、`usePreferences.ts:27–31` | 阅读 |
| W-11 | 用户编辑分两步存（先名字后角色）；角色被拒（最后一个管理员）时列表不刷新，仍显示旧名字 | `features/users/UserEditor.tsx:80–93` | 阅读 |
| W-12 | shadcn 默认的英文无障碍标签：`pagination.tsx:15` 的 `"pagination"`、`spinner.tsx:9` 的 `"Loading"`；后者在 `ImportDialog.tsx:267`、`ExportDialog.tsx:255`、`RoleEditor.tsx:165` 未 `aria-hidden`，"Loading" 混进按钮名 | `components/ui/` | 核对 |
| W-13 | 登录页把 `?error=` 原样显示（React 已转义，非 XSS，但可构造链接显示任意文字）。无 `next` 参数，不存在开放重定向 | `routes/Login.tsx:32–35` | 阅读 |

---

## 6. 违反章程（C）

| # | 条款 | 现状 | 位置 | 核实 |
|---|---|---|---|---|
| C-1 | III：写操作须有成功/失败 toast | **全仓库零处调用 `toast`，`<Toaster>` 未挂载**。反馈靠 inline `Alert`，部分成功写操作无任何反馈（列表里删资产 `Assets.tsx:193`、`CrudPage` 新建） | 全局 | 核对 |
| C-2 | III：禁止内联 `style` | `RailRow.tsx:61`、`:69`（`marginInlineStart: depth * 16`）、`DistributionBar.tsx:128`（宽度百分比）。都是运行时值，需豁免或换做法（如 CSS 变量 + 任意值类） | `features/common/`、`features/overview/` | 核对 |
| C-3 | I：禁止丢弃 error | `n, _ := res.RowsAffected()`：`asset/pipeline.go:300`、`schema/vendor_store.go:128`、`:158`、`:347`、`model_binding.go:203`、`group_store.go:301`；`v, _ := GetVendor`（`vendor_store.go:150`）；`before, _ := s.users.Get`（`handlers_users.go:141`） | 多处 | 核对 |
| C-4 | CLAUDE.md：表单用 `Field` 而非 `div + Label` | `features/common/ConfirmDialog.tsx:122–157` | 阅读 |

---

## 7. 文档与运维（O）

| # | 问题 | 核实 |
|---|---|---|
| O-1 | 根 `CLAUDE.md` 写「十八个全局开关」，实际 **19 个**（多了 `transfer.audit`）。前后端两份清单彼此一致，只是文档过时 | 核对 |
| O-2 | `deploy/docker-compose.yml:101–103` 注释仍写「没有角色，谁登录都能做任何事」，013 起已不成立 | 阅读 |
| O-3 | `deploy/smoke.sh:122–123` 的 `grep -qv smoke_both` 只因 gin 输出单行 JSON 才碰巧正确，应为 `! grep -q`；冒烟不覆盖导入、导出、流转 | 阅读 |
| O-4 | `scratch` 镜像没有 `/tmp`：超出 gin 内存阈值的上传会落盘失败，报的却是「需要文件」 | 阅读 |
| O-5 | 门禁 5 在 CI 里也是对新建空库跑 `verify`，形同虚设；建议对 `seed` 后的库跑 | 核对 |
| O-6 | 核心覆盖率 80.9% 贴线；修 D 族时补测试会顺带抬高 | 核对 |

---

## 8. 需要开发者拍板的问题（Q）

| # | 问题 | 影响的条目 | 我的倾向 |
|---|---|---|---|
| Q-1 | `user.manage` 与 `role.manage` 能否创建、重置、停用、提升**管理员**？（`role.manage` 现在也能给自己的角色加满 19 个开关，或把别人改成 `role-admin`） | S-1、S-2 | 只有 `is_admin` 能动管理员账号和授予 `is_admin`；`role.manage` 不能给自己当前的角色加权限 |
| Q-2 | 导出/打印：分页取全量，还是超过 N 条明确拒绝？ | F-1 | 导出分页取全量（上限 10000 保留并明确报错）；打印超过 200 明确拒绝 |
| Q-3 | 持有方名字是否在同一类型内全局唯一？ | F-3 | 不改约束，导入时像型号一样报歧义 |
| Q-4 | 审计是否与改动同一事务写？ | F-6 | 是，`Record` 接收 `tx` |
| Q-5 | `holder_id` 在领域层校验存在（因可指实体或用户，外键覆盖不了） | D-6、F-2 | 是，在流转与创建的写事务内校验 |
| Q-6 | toast：按章程补上，还是修订章程认可 inline `Alert`？ | C-1 | 需要你定；两种都行，但现在代码与章程不一致 |
| Q-7 | `PATCH /assets/:id` 实为整体替换：省略 `attrs` 会清空全部值，省略 `status` 会被设成 `in_stock` 并记一次入库（`handlers_assets.go:179`） | — | 改为真正的部分更新，或改用 `PUT` 并写进合约 |
| Q-8 | 表达式是否需要内存/长度上限？ | D-10 | 给 `repeat`/`pad` 加长度上限即可 |

---

## 9. 建议的修复顺序

按章程原则 II，每个修复**先提交复现缺陷的失败测试，再提交修复**；在分支上做，不推送。

1. **D 族（D-1 至 D-4，连同 D-9 的 verify 盲区）**：会静默损坏数据。审阅时的复现测试可直接改成正式失败测试。
2. **F-1、F-2、D-6**：结果错误且无提示。F-2/D-6 依赖 Q-5。
3. **S-1 至 S-5**：等 Q-1 定了再动。
4. **W-1、W-2、W-6、F-4、F-5、D-5**：改动小、收益明确。
5. 其余低严重度条目与 C、O 两类，可以一批清掉。

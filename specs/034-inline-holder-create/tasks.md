# 任务：034 录入时新建持有方

- [x] T001 `SearchSelect` 增加可选的 `create` 入口：常驻在列表末尾（不参与过滤），带当前搜索词；可禁用并给理由
- [x] T002 `HolderCreateDialog` 接受预填名称，建好后把新持有方交给调用方
- [x] T003 `NewAssetDialog` 接上：叠层新建、建好自动选中、权限禁用
- [x] T004 中英文案；DOM 测试（见 spec 验收）
- [x] T005 门禁与实机走查；`docs/rules/web-forms.md` 记一条

## 记录

### 2026-12-22

- 实现（`a6c76f9`）：`SearchSelect` 加了可选的 `create`；`HolderCreateDialog` 加了 `initialName`、`onCreated`；`NewAssetDialog` 接上，克隆走的是同一张表单。没有新增基础组件。
- 踩到的坑：cmdk 会把没有匹配项的整个分组藏起来，常驻行所在的 `CommandGroup` 也要 `forceMount`。DOM 测试先抓到了这一点。
- DOM 测试三条（`tests/newAsset.test.tsx`）：
  - 输入新名称后新建，名称已预填；建好自动选中，备注和 MAC 都还在；提交时带的是新持有方的 id。
  - 与已有持有方同名时，只给不带名称的「新建持有方…」。
  - 没有 `holder.create` 权限时，这一项禁用并写明原因。
- 门禁：tsc、eslint 通过，vitest 75 个文件、654 条全过。本轮没有改 Go 代码。
- 实机（Chrome，临时实例）：
  - 录入表单里输入「走查机房NNNN」，出现「新建持有方「走查机房NNNN」…」。
  - 点开后名称已预填；建好后选择框显示新名称，备注还在。
  - 保存后设备页的当前持有方就是它。
- 未做：流转「转移到」、设备编辑「默认归属」里的同一入口，按规格「本轮不做」，等开发者定。

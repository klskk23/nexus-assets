# 表达式引擎

改 `internal/compute` 之前读这一份。

- **表达式引擎是 expr-lang/expr，不是 `text/template`**（011 起）。
  `hex2dec(attrs.mac)`、`attrs.mac | hex2dec() | pad(16)`、`a == b ? x : y`、`??` 都可用。
  **管道把左值传成第一个参数**，与旧引擎相反 —— 自定义函数的签名都是「主语在前」。
  `internal/compute/translate.go` 保留着旧语法的转换器，供从旧备份恢复的人使用。

- **`internal/compute` 的 AST 护栏不是加固，是前提。** 旧语法的贫乏白送了三样东西，
  新语法把它们拿走了：非常量下标（会让「读了哪些字段」无法回答）、遍历构造、
  未定义的名字（会静默变成空值拼进编号）。三者都在 `parse.go` 的 `guard` 里拒绝。
  **动这个文件前先读 `docs/guides/research-expr-engine.md`。**

- **函数的参数个数在解析时检查，输出长度有上限**（032 决策 246）。expr 只在运行时
  才发现 `pad(attrs.x)` 少一个参数 —— 那时它已经通过了 `Parse`、被绑到了类别上，
  之后这个类别的每一次保存都以 index out of range 失败。白名单里每个函数都登记了
  参数个数，`guard` 按它拒绝。`repeat` 与 `pad` 的结果不得超过 `maxOutputLen`
  （4096 字符）：表达式只有管理员能写，但一次手滑的 `pad(x, 1e9)` 足以让进程分配上 GB。

- **数值字段拒绝 `NaN` 与 `±Inf`**（032 决策 246）。它们能通过 min/max 比较
  （与 NaN 的比较全为假），却写不进 JSON，结果是 500 而不是字段错误。

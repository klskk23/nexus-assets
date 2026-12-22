# 账号、会话与权限边界

改 `internal/auth`、`internal/authz` 之前读这一份。
权限开关本身的规则在根 `CLAUDE.md` 里 —— 加开关要同时改前端，没有哪个目录能提醒到那一步。

- **域名白名单支持 `*.example.com`**（决策 86，任意子域名、**不含**父域名本身；
  两者都要写两条）。只认开头的 `*.`，别处的 `*` 是普通字符。
  **开着 `NEXUS_OIDC_REQUIRE_HD` 时比对的是 hd 声明**（Workspace 主域名），不是邮箱后缀。

- **OIDC 有两道门**（决策 88）：没账号的走域名白名单 + hd 校验；**已有启用账号的直接放行**，
  不看域名 —— 这是外部协作者（`x@gmail.com`）的入口，别为此把 `gmail.com` 加进白名单。
  这道门**放宽 hd**（个人 Google 没有 hd）但**不放宽「邮箱已验证」**；**停用的账号不算邀请**。

- **OIDC 被拒时回登录页带的是代码，不是文案**（033 W-13）：`/login?error=<代码>`，
  代码由 `handlers_oidc.go` 的 `signInRefusal` 按目录键映射，登录页只认 `t.login.refusals`
  里的几个，其余一律显示 `oidc_failed`。以前带的是渲染好的句子，登录页原样显示，
  任何人都能发一个真登录页的链接让它说任意的话。具体被拒的域名、地址只进服务端日志。
  **新增一种 OIDC 拒绝要动三处**：服务端的键、`signInRefusal` 的映射、两份前端目录的 `refusals`
  （漏了映射不会报错，只会落到通用文案）。
- **OIDC 收养同邮箱的本地账号**（决策 87）：保留角色、名字与密码，记下 `oidc_subject`。
  「第一个 OIDC 用户当管理员」**按 `oidc_subject` 计数**，不按 `auth_type` ——
  被收养的账号仍是 local，按类型数会把它漏掉，下一位同事就会白捡一个管理员。

- **会话是可续期的，凭证有两张**（012 决策 73）。访问令牌 15 分钟、存 localStorage；
  刷新令牌只进 **HttpOnly Cookie**，服务端 `sessions` 表存哈希。
  **每次续期都轮换**，重放已轮换的令牌 = 吊销整条 family。
  前端 `lib/api.ts` 的 `refreshSession` **必须单飞**（一个 in-flight promise）——
  否则页面挂载时的并发查询会把自己的会话当成盗用烧掉。
  401 由 api 客户端自己续期后重放一次，页面不该看到它。

- **API 密钥等同于它的主人**（012 决策 74）。`Bearer nxk_<前缀>.<密钥>`，只存哈希，
  明文只在创建响应里出现一次。别再给它加第二套权限模型。

- **语言与主题存在账号上**（012 决策 75）。`users.lang` / `users.theme`，
  空字符串=跟随系统，字段缺席=不动。浏览器那份只是首屏缓存。

- **重置密码当场吊销那个人的全部会话**（014 决策 94）。`token_version` 从 001 起
  就带在 JWT 里、注释写着「carried but not yet checked」，现在中间件真的比对了：
  `POST /users/:id/password` 让 `token_version + 1` 并 `Sessions.RevokeUser`。
  少了这一半，重置只是换了个哈希 —— 而管理员按这个按钮，
  多半正是因为这个账号出事了，15 分钟的窗口正好落在最不该有窗口的时候。
  **改 `Middleware` 时别把这三步的顺序打乱**：认出凭证 → 账号仍启用 → 版本一致。

- **只有管理员能动管理员**（032 决策 234）。`user.manage` 与 `role.manage` 从前各自
  都等于管理员：前者能建一个绑管理员角色的账号、能重置管理员的密码再以他登录；
  后者能给自己所在的角色加满所有开关。现在：
  - 账号若在 `is_admin` 角色上，**对它的重置密码、停用/启用、改名、改角色只有管理员能做**；
  - 把任何账号绑到 `is_admin` 角色（新建时或改角色时），只有管理员能做；
  - `role.manage` **不能修改自己当前所在的角色**（管理员角色本来就不可编辑）；
  - **建账号同时需要 `user.manage` 与 `role.manage`** —— 建账号必须选角色（无默认值是有意的），
    而 013 规定绑定角色归 `role.manage`。
  守卫在 handler 里按「调用者是不是管理员 + 目标是不是管理员」判断，**不是新开关** ——
  加开关要动六个地方，而这条规则没有「谁可以被授予」的余地。

- **重置密码同时吊销那个人的全部 API 密钥**（032 决策 235）。决策 94 只吊销了会话：
  中间件只对 JWT 比对 `token_version`，`nxk_` 密钥不受影响，而 `POST /api-keys`
  不需要任何开关、`days: 0` 即永不过期 —— 拿到一张 15 分钟令牌的人先铸一把永久密钥，
  管理员按「重置密码」之后它照常可用。现在吊销会话、吊销密钥、`token_version + 1`
  在**同一个写事务**里。

- **OIDC subject 不符即拒绝**（032 决策 236）。账号已记下 `oidc_subject` 而这次登录的
  subject 不同 → 拒绝，不改绑。`LinkOIDC` 的注释一直说 subject 是为了防「Workspace
  把地址回收后分给新人」，可 `UpsertUser` 从不比对 —— 新人登录就拿到前任的账号与角色。
  真要换人，由管理员停用旧账号、另建新账号。

- **刷新令牌只能被消费一次**（032 决策 237）。轮换在一个写事务里完成：读、判断、
  退役旧令牌（`WHERE id = ? AND revoked_at IS NULL`，影响行数必须为 1）、签发新令牌。
  从前读在事务外，两个并发请求拿同一张令牌都能通过「未吊销」检查、各得一张新令牌，
  重放检测只在请求恰好串行时才生效。

- **本地登录限流**（032 决策 238）。同一邮箱 15 分钟内失败 10 次、同一来源 IP 15 分钟内失败
  50 次 → `429` 并带 `Retry-After`；成功登录清零该邮箱的计数。计数在进程内存里 ——
  单进程部署，重启清零是可接受的代价，换来不引入任何外部依赖。
  **来源 IP 只信回环与私网地址转来的 `X-Forwarded-For`**（`server.go` 的 `trustedProxies`）。
  gin 默认信任所有代理，直连的客户端每次换一个头就永远填不满来源窗口；
  而什么都不信又会让反向代理后面所有人共用 127.0.0.1 这一个窗口，50 次失败就把全公司锁在外面。
  反向代理若不在这些网段（例如公网上的另一台机器），来源计数会退化成按代理计 —— 那时要改这张表。
  未知邮箱与 OIDC 账号**也跑一次 bcrypt**（对一个固定哈希），响应时间不再暴露
  「这个邮箱有没有本地账号」—— 文案早就统一了，时间却一直在说实话。

- **HTTP 边界**（032 决策 239）：
  - 安全响应头：`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、
    `Referrer-Policy: same-origin`、CSP（`default-src 'self'`，样式放行 `'unsafe-inline'`
    —— Radix 的定位写在内联样式里；`/docs` 的 Swagger 资源是自托管的）。访问令牌在
    localStorage 里，一处 XSS 就是整号接管，这几行是最便宜的那道墙。
  - `/auth/login` 只收 `application/json`。`ShouldBindJSON` 不看 Content-Type，跨站的
    `text/plain` 表单能把受害者的浏览器登进攻击者的账号（login CSRF），而带 JSON
    Content-Type 的跨站请求会先触发 CORS 预检、被浏览器拦下。
  - 上传在解析之前就按上限截断（`http.MaxBytesReader`），不是解析完整个 multipart 才看大小。
  - 服务进程用带超时的 `http.Server`（`cmd/nexus/main.go`），不是 gin 的裸 `Run`。
  - OIDC 的 state cookie 与刷新 cookie 一样按 `isTLS(c)` 判 `Secure` —— 前者从前看
    `c.Request.TLS`，在反向代理后面永远为假。

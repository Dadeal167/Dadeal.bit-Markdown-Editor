# 知乎 OAuth 联调

应用 1817 登记的授权回调为 `https://dadealbit.xyz/auth/zhihu/`。服务端的 [知乎 OAuth 模块](./_shared/zhihu-oauth.ts) 使用同一个地址发起授权和换取令牌。

| 部署配置 | 用途 |
| --- | --- |
| `ZHIHU_OAUTH_APP_ID` | 发起知乎授权，正式应用填 `1817` |
| `ZHIHU_OAUTH_APP_KEY` | 服务端用授权码换令牌 |
| `ZHIHU_ACCESS_SECRET` | 服务端与用户令牌一起读取公开创作、关注和收藏夹 |

部署时将凭证存入服务端 Secret。列表请求必须包含尚未过期的用户令牌。令牌过期后由用户重新授权。用户的邮箱和手机号无需进入列表响应。

## App 1817 实测 · 2026-12-22

- 浏览器完成知乎授权后，回调包含 `authorization_code` 和原样返回的 `state`。同一次回调可能触发多次请求。调用方应生成随机 `state`，关联到发起授权的浏览器会话，并在短时有效期内原子消费。
- 服务端授权码交换成功。用用户访问令牌请求 `GET https://openapi.zhihu.com/user` 返回 HTTP 200，响应顶层包含有效的数字 `uid` 和字符串 `hash_id`。
- 关联 Supabase 账号时，以无损解析后保存为字符串的 `uid` 为依据。邮箱和手机号可能缺失或变更。
- 本次使用隔离的浏览器验证知乎接口。

## 部署与验收

1. 在 Supabase 项目执行 [知乎账号迁移](../migrations/20261222000000_zhihu_auth.sql)。授权流程和账号映射表仅向服务端角色开放。
2. 部署 `zhihu-auth` Edge Function。使用仓库中 `supabase/config.toml` 的函数配置。服务端对绑定和列表请求自行验证 Supabase 会话。
3. 将官网的 `auth/zhihu/`、首页登录改动及在线编辑器作为同一次发布。回调页在已登记的正式域名下读取发起授权时的浏览器会话，验证后进入原入口。
4. 用同一个知乎账号重新登录一次，确认云端账号一致。再用已有云端草稿的账号测试显式绑定、三类数据读取、过期后重新授权和跨账号隔离。

已有账号绑定时，授权完成后继续使用原 Supabase 账号。首次使用未关联的知乎账号登录时，系统创建独立的云端账号。数据列表在用户点击时请求，同一账号两次读取至少间隔两秒。

运行 `node --test scripts/check-zhihu-oauth.mjs scripts/check-zhihu-auth-edge.mjs` 可用模拟响应核对回调校验、账号创建与绑定、授权过期及分页。

参考 [知乎 OAuth 应用集成](https://developer.zhihu.com/docs?key=zhihu_oauth_integrated)、[知乎官方接入资料](https://developer-cdn.zhihu.com/zhihu-cli/releases/stable/skill/zhihu-cli-skill.zip) 和 [知乎用户内容 API](https://developer.zhihu.com/docs?key=user_contents)。

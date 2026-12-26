# 雷点反馈接收 Worker

接收「雷点」App 发来的意见反馈，存入 Cloudflare KV，并提供一个带密码的管理网页查看全部反馈。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/bettyeharrisgfi499-sketch/leidian-releases/tree/main/feedback-worker)

## 一键部署

点上面的按钮，登录 Cloudflare，按页面提示走：

1. 它会自动把这个仓库复制到你的 GitHub 账号下；
2. 自动创建 KV 命名空间并绑定为 `LEIDIAN_KV`；
3. 页面会让你填 `ADMIN_PASSWORD`，这是管理网页的登录密码，自己设，不要告诉任何人；
4. 部署完成后得到一个 `https://leidian-feedback.你的子域名.workers.dev` 地址。

## 使用

- App 的反馈上传地址填：`https://你的地址/feedback`
- 浏览器打开 `https://你的地址/` 看反馈，用户名 `admin`，密码是你部署时设的 `ADMIN_PASSWORD`
- 打开 `https://你的地址/health` 看到 `ok` 说明服务正常

附件只记录文件名，图片和视频本身不上传。

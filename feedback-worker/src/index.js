// 「雷点」反馈接收 Worker
// 1) POST /feedback  接收 App 发来的反馈 JSON，存入 KV（绑定名 LEIDIAN_KV）
// 2) GET  /          管理网页：浏览器打开看所有反馈（需管理员密码）
// 3) GET  /health    健康检查，返回 ok（测大陆网络能不能连通）
//
// 部署前必须在 Worker 设置里加一个密钥（Secret）：
//   变量名 ADMIN_PASSWORD，值是你自己设的管理密码（不要发给任何人）。
// 没设这个密钥时，管理网页会被锁住打不开，防止反馈被陌生人看到。

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 健康检查：手机流量打开 https://你的地址/health 看到 ok 说明能连通
    if (url.pathname === "/health") {
      return text("ok");
    }

    // 网站图标直接放行：否则浏览器请求图标时拿到 401，会反复弹登录框
    if (url.pathname === "/favicon.ico") {
      return new Response(null, { status: 204 });
    }

    // 接收反馈：App 的 WEBHOOK_URL 填 https://你的地址/feedback
    // （填根地址 https://你的地址 也行，POST 到 / 同样接收）
    if (request.method === "POST" &&
        (url.pathname === "/feedback" || url.pathname === "/")) {
      return receiveFeedback(request, env);
    }

    // 下面都是管理端，先验密码
    const authError = checkAdmin(request, env);
    if (authError) return authError;

    if (request.method === "GET" && url.pathname === "/") {
      return new Response(ADMIN_PAGE, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (request.method === "GET" && url.pathname === "/api/list") {
      return listFeedback(env);
    }

    if (request.method === "DELETE" && url.pathname === "/api/item") {
      const key = url.searchParams.get("key") || "";
      if (!key.startsWith("fb:")) return json({ ok: false, error: "bad key" }, 400);
      await env.LEIDIAN_KV.delete(key);
      return json({ ok: true });
    }

    return text("not found", 404);
  },
};

// ---------- 接收并存入 KV ----------
async function receiveFeedback(request, env) {
  let raw;
  try {
    raw = await request.text();
  } catch (e) {
    return json({ ok: false, error: "read failed" }, 400);
  }
  if (!raw || raw.length > 32768) {
    return json({ ok: false, error: "too large" }, 413);
  }

  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return json({ ok: false, error: "bad json" }, 400);
  }

  const content = typeof data.content === "string" ? data.content.trim() : "";
  if (!content || content.length > 2000) {
    return json({ ok: false, error: "bad content" }, 400);
  }

  const now = Date.now();
  const record = {
    type: typeof data.type === "string" ? data.type.slice(0, 50) : "未分类",
    content: content,
    device: {
      model: str(data.device && data.device.model, 100),
      system: str(data.device && data.device.system, 50),
      appVersion: str(data.device && data.device.appVersion, 30),
    },
    time: str(data.time, 30),          // App 端填写时间
    timeMs: typeof data.timeMs === "number" ? data.timeMs : null,
    attachments: Array.isArray(data.attachments)
      ? data.attachments.slice(0, 10).map(function (a) {
          return { name: str(a && a.name, 200), kind: str(a && a.kind, 20) };
        })
      : [],
    receivedAt: new Date(now).toISOString(),  // 服务器收到时间
    receivedMs: now,
  };

  const key = "fb:" + String(now).padStart(15, "0") + ":" + crypto.randomUUID();
  await env.LEIDIAN_KV.put(key, JSON.stringify(record));
  return json({ ok: true });
}

// ---------- 列出全部反馈（倒序，最新在前） ----------
async function listFeedback(env) {
  const keys = [];
  let cursor;
  for (let page = 0; page < 5; page++) {
    const res = await env.LEIDIAN_KV.list({ prefix: "fb:", limit: 1000, cursor: cursor });
    for (const k of res.keys) keys.push(k.name);
    if (res.list_complete) break;
    cursor = res.cursor;
  }

  const items = [];
  for (const key of keys) {
    const value = await env.LEIDIAN_KV.get(key);
    if (!value) continue;
    try {
      const rec = JSON.parse(value);
      rec.key = key;
      items.push(rec);
    } catch (e) { /* 坏数据跳过，不让整页挂掉 */ }
  }
  items.sort(function (a, b) { return (b.receivedMs || 0) - (a.receivedMs || 0); });
  return json({ ok: true, count: items.length, items: items });
}

// ---------- 管理员密码（HTTP Basic Auth） ----------
function checkAdmin(request, env) {
  if (!env.ADMIN_PASSWORD) {
    return text("还没设置 ADMIN_PASSWORD 密钥，管理页已锁定。去 Worker 设置里加一个 Secret：变量名 ADMIN_PASSWORD，值设你自己的密码。", 503);
  }
  const header = request.headers.get("Authorization") || "";
  if (header.startsWith("Basic ")) {
    try {
      const decoded = atob(header.slice(6));
      const idx = decoded.indexOf(":");
      const user = decoded.slice(0, idx);
      const pass = decoded.slice(idx + 1);
      if (user === "admin" && pass === env.ADMIN_PASSWORD) return null;
    } catch (e) { /* 落到下面要求登录 */ }
  }
  return new Response("需要登录", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="leidian-feedback"' },
  });
}

// ---------- 小工具 ----------
function str(v, max) {
  return typeof v === "string" ? v.slice(0, max) : "";
}
function text(body, status) {
  return new Response(body, {
    status: status || 200,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status: status || 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

// ---------- 管理网页（手机浏览器也能看） ----------
const ADMIN_PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>雷点反馈收件箱</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 0; background: #fff7ec; color: #222; }
  header { padding: 16px; background: #ff8c1a; color: #fff; }
  header h1 { margin: 0; font-size: 20px; }
  header p { margin: 4px 0 0; font-size: 13px; opacity: .9; }
  .bar { display: flex; gap: 8px; padding: 12px 16px; }
  .bar input { flex: 1; padding: 10px; border: 1px solid #ddd; border-radius: 8px; font-size: 15px; }
  .bar button { padding: 10px 16px; border: 0; border-radius: 8px; background: #ff8c1a; color: #fff; font-size: 15px; }
  #list { padding: 0 16px 24px; }
  .card { background: #fff; border-radius: 12px; padding: 14px; margin-bottom: 12px;
          box-shadow: 0 1px 4px rgba(0,0,0,.08); }
  .type { display: inline-block; background: #ffe3c2; border-radius: 999px;
          padding: 2px 10px; font-size: 13px; }
  .content { margin: 10px 0; font-size: 16px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
  .meta { font-size: 13px; color: #777; line-height: 1.7; }
  .del { float: right; border: 0; background: none; color: #c00; font-size: 14px; }
  .empty { text-align: center; color: #999; padding: 40px 0; }
</style>
</head>
<body>
<header>
  <h1>雷点反馈收件箱</h1>
  <p id="count">加载中…</p>
</header>
<div class="bar">
  <input id="q" type="search" placeholder="搜索反馈内容">
  <button id="refresh">刷新</button>
</div>
<div id="list"></div>
<script>
var all = [];
function fmt(ms) {
  if (!ms) return "";
  var d = new Date(ms);
  function p(n) { return (n < 10 ? "0" : "") + n; }
  return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
         " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
function render() {
  var q = document.getElementById("q").value.trim();
  var list = document.getElementById("list");
  list.textContent = "";
  var shown = all.filter(function (r) {
    return !q || (r.content + r.type).indexOf(q) >= 0;
  });
  document.getElementById("count").textContent =
    "共 " + all.length + " 条" + (q ? "，筛选出 " + shown.length + " 条" : "");
  if (!shown.length) {
    var e = document.createElement("div");
    e.className = "empty";
    e.textContent = all.length ? "没有匹配的反馈" : "还没有收到反馈";
    list.appendChild(e);
    return;
  }
  shown.forEach(function (r) {
    var card = document.createElement("div"); card.className = "card";
    var del = document.createElement("button"); del.className = "del";
    del.textContent = "删除";
    del.onclick = function () {
      if (!confirm("删除这条反馈？")) return;
      fetch("/api/item?key=" + encodeURIComponent(r.key), { method: "DELETE", credentials: "same-origin" })
        .then(load);
    };
    var type = document.createElement("span"); type.className = "type";
    type.textContent = r.type || "未分类";
    var content = document.createElement("div"); content.className = "content";
    content.textContent = r.content || "";
    var meta = document.createElement("div"); meta.className = "meta";
    var dev = r.device || {};
    var lines = [
      "收到：" + fmt(r.receivedMs),
      "设备：" + (dev.model || "未知") + " · " + (dev.system || "") +
        " · App " + (dev.appVersion || "")
    ];
    if (r.attachments && r.attachments.length) {
      lines.push("附件（仅文件名）：" +
        r.attachments.map(function (a) { return a.name; }).join("、"));
    }
    meta.textContent = lines.join("\\n");
    meta.style.whiteSpace = "pre-wrap";
    card.appendChild(del);
    card.appendChild(type);
    card.appendChild(content);
    card.appendChild(meta);
    list.appendChild(card);
  });
}
function load() {
  document.getElementById("count").textContent = "加载中…";
  fetch("/api/list", { credentials: "same-origin" }).then(function (r) { return r.json(); }).then(function (d) {
    all = d.items || [];
    render();
  }).catch(function () {
    document.getElementById("count").textContent = "加载失败，点刷新重试";
  });
}
document.getElementById("q").addEventListener("input", render);
document.getElementById("refresh").addEventListener("click", load);
load();
</script>
</body>
</html>`;

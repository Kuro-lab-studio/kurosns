/**
 * KURO SNS legacy URL selector.
 * This worker serves only kurolab.cc.cd/kurosns and its subpaths.
 * It performs no application/API/data requests.
 */
function escapeAttribute(value) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
function destination(hostname, pathname, search) {
  const target = new URL(`https://${hostname}`);
  target.pathname = pathname || "/";
  target.search = search;
  return escapeAttribute(target.toString());
}
export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (!/^\/kurosns(?:\/|$)/.test(url.pathname)) return new Response("Not Found", { status: 404 });
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
    }
    const forwardedPath = url.pathname.replace(/^\/kurosns/, "") || "/";
    const primaryUrl = destination("kurosns.cc.cd", forwardedPath, url.search);
    const secondaryUrl = destination("kuro2.cc.cd", forwardedPath, url.search);
    const html = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="theme-color" content="#10111c">
<title>KURO SNS｜公開先を選択</title>
<style>
:root{color-scheme:dark;--bg:#10111c;--panel:#191b2b;--line:#30334a;--text:#f6f7ff;--muted:#a9acc2;--accent:#7772ff}
*{box-sizing:border-box}
html,body{min-height:100%;margin:0}
body{min-height:100vh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 0%,#34306b 0%,#17182a 42%,var(--bg) 78%);font-family:system-ui,-apple-system,"Segoe UI","Noto Sans JP",sans-serif;color:var(--text)}
main{width:min(100%,520px);padding:clamp(26px,6vw,44px);border:1px solid var(--line);border-radius:26px;background:linear-gradient(160deg,rgba(32,34,55,.98),rgba(22,24,39,.98));box-shadow:0 28px 90px #0007}
.brand{display:flex;align-items:center;gap:12px;margin-bottom:34px;font-size:19px;font-weight:850;letter-spacing:.04em}
.mark{display:grid;place-items:center;width:40px;height:40px;border-radius:13px;background:linear-gradient(145deg,#8984ff,#514bd5);font-size:19px;font-weight:900;color:white}
.eyebrow{margin:0 0 10px;color:#a9a5ff;font-size:12px;font-weight:800;letter-spacing:.16em}
h1{margin:0;font-size:clamp(24px,5vw,32px);line-height:1.45;letter-spacing:.01em}
.intro{margin:12px 0 28px;color:var(--muted);font-size:14px;line-height:1.9}
.options{display:grid;gap:12px}
a.option{display:flex;align-items:center;justify-content:space-between;gap:15px;min-height:82px;padding:17px 19px;border:1px solid var(--line);border-radius:17px;color:var(--text);text-decoration:none;transition:transform .16s ease,border-color .16s ease,background .16s ease}
a.option.primary{border-color:#7772ff;background:linear-gradient(110deg,#5752d6,#4742b8)}
a.option.secondary{background:#202237}
a.option:hover{transform:translateY(-2px);border-color:#aaa6ff}
a.option:focus-visible{outline:3px solid #c3c0ff;outline-offset:3px}
.option-copy{display:grid;gap:5px;min-width:0}
.option-name{font-size:16px;font-weight:800}
.option-host{color:#d1d2ec;font-size:12px;overflow-wrap:anywhere}
.arrow{font-size:23px;line-height:1;flex:none}
.note{margin:22px 0 0;color:#969ab3;font-size:12px;line-height:1.8;text-align:center}
@media(max-width:420px){body{padding:14px}main{border-radius:21px;padding:24px 19px}.brand{margin-bottom:27px}}
@media(prefers-reduced-motion:reduce){a.option{transition:none}}
</style>
</head>
<body>
<main>
  <div class="brand"><span class="mark" aria-hidden="true">K</span><span>KURO SNS</span></div>
  <p class="eyebrow">PUBLIC ACCESS</p>
  <h1>アクセス先を選択してください</h1>
  <p class="intro">KURO SNSの公開先を選べます。どちらからアクセスしても、同じアカウントとデータを利用できます。</p>
  <nav class="options" aria-label="KURO SNS 公開先">
    <a class="option primary" href="${primaryUrl}">
      <span class="option-copy"><span class="option-name">第一公開先</span><span class="option-host">kurosns.cc.cd</span></span>
      <span class="arrow" aria-hidden="true">→</span>
    </a>
    <a class="option secondary" href="${secondaryUrl}">
      <span class="option-copy"><span class="option-name">第二公開先</span><span class="option-host">kuro2.cc.cd</span></span>
      <span class="arrow" aria-hidden="true">→</span>
    </a>
  </nav>
  <p class="note">アカウント・投稿・チャットなどのデータは共通です。</p>
</main>
</body>
</html>`;
    return new Response(request.method === "HEAD" ? null : html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow",
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'"
      }
    });
  }
};

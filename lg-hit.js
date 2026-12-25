/*
 * 링구아 카드뉴스 열람 세기(대표 12-18) — 모든 덱이 이 파일 하나를 불러온다. 쿠키 · 저장소 없음 · 글자 · 디자인에 손대지 않는다.
 *   deck_view  덱을 열 때 한 번(이름 = 덱 폴더 이름).
 *   deck_depth 덱을 떠나거나 숨길 때(pagehide · 탭 숨김) — 가장 멀리 본 장(1부터)과 전체 장 수. 앞서 보낸 것보다 더 멀리 봤을 때만 다시 보낸다(서버가 한 줄로 합침).
 * 「본 장」 = 넘기는 칸(.viewport 의 .slide · .card — 없으면 section.slide)이 그 칸의 절반 이상 보일 때(IntersectionObserver). 밀기 · 끌기 · 화살표 · 점 · 해시 이동을 가리지 않는다.
 * 받는 곳 = linguaedu-web 의 /api/hit. 사이트 주소(/cardnews/*)로 열리면 같은 출처라 /api/hit, GitHub Pages 에서 바로 열리면 https://www.linguaedu.co.kr/api/hit(허용 출처 검사).
 * 직원 판별: 사이트 주소로 열린 덱은 직원 쿠키가 통하고, GitHub Pages 에서 직접 연 덱은 쿠키가 없어 학원 공인 IP(OFFICE_IPS)로만 가려진다.
 */
(function () {
  "use strict";
  if (window.__lgHit || location.protocol === "file:") return;
  window.__lgHit = 1;

  // 깃허브 주소로 들어온 사람은 홈페이지의 같은 덱으로 보낸다(대표 12-25 「깃허브 주소로 되어있는거 전부 홈페이지로 옮겨」) — 열람은 그쪽에서 한 번만 센다.
  // 카드뉴스 첫 화면은 링구아 뉴스로. 다른 화면에 끼워져 열린 덱은 그대로 둔다.
  if (location.hostname === "linguaedu-hq.github.io" && window.top === window) {
    var page = location.pathname.replace(/^\/cardnews\/*/, "").replace(/(^|\/)$/, "$1index.html");
    location.replace("https://www.linguaedu.co.kr" + (page === "index.html" ? "/lingua-news" : "/cardnews/" + page + location.search + location.hash));
    return;
  }

  var SITE_ENDPOINT = "https://www.linguaedu.co.kr/api/hit";
  var endpoint = /(^|\.)linguaedu\.co\.kr$/.test(location.hostname) ? "/api/hit" : SITE_ENDPOINT;

  // 덱 이름 = /cardnews/ 뒤 폴더 경로(index.html · 끝 빗금 뺌). 사이트 안 주소와 GitHub Pages 주소가 같은 이름을 낸다.
  var raw;
  try {
    raw = decodeURIComponent(location.pathname);
  } catch (e) {
    raw = location.pathname; // 깨진 %글(주소를 손으로 고친 경우) — 그대로 두면 아래 검사에서 걸러진다
  }
  var id = raw.replace(/^\/+/, "").replace(/^cardnews\//, "").replace(/index\.html$/, "").replace(/\/+$/, "");
  if (!id || id.length > 80 || !/^[A-Za-z0-9][A-Za-z0-9._\/-]*$/.test(id)) return;
  var path = "/cardnews/" + id + "/";

  function send(o) {
    o.p = path;
    o.n = id;
    if (navigator.webdriver) o.w = 1;
    var body = JSON.stringify(o);
    try {
      if (navigator.sendBeacon && navigator.sendBeacon(endpoint, body)) return;
    } catch (e) {}
    try {
      fetch(endpoint, { method: "POST", body: body, headers: { "content-type": "text/plain;charset=UTF-8" }, keepalive: true, credentials: "same-origin" }).catch(function () {});
    } catch (e) {}
  }

  function slideList() {
    var vp = document.querySelector(".viewport");
    var list = vp
      ? [].filter.call(vp.children, function (el) {
          return /(^|\s)(slide|card)(\s|$)/.test(el.className || "");
        })
      : [];
    if (!list.length) list = [].slice.call(document.querySelectorAll("section.slide"));
    return { vp: vp, list: list };
  }

  function start() {
    var s = slideList();
    var total = s.list.length;
    if (!total || total > 500) return;
    var furthest = 1;
    var sent = 0;

    function seen(entry) {
      if (!entry.isIntersecting) return false;
      if (entry.intersectionRatio >= 0.5) return true;
      // 칸이 화면보다 커서 절반 비율에 못 닿는 세로 덱: 칸이 화면의 절반 이상을 덮으면 본 것
      var r = entry.rootBounds;
      var i = entry.intersectionRect;
      return !!r && i.width * i.height >= 0.5 * r.width * r.height;
    }

    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (en) {
            if (!seen(en)) return;
            var k = s.list.indexOf(en.target) + 1;
            if (k > furthest) furthest = k;
          });
        },
        { root: s.vp || null, threshold: [0, 0.25, 0.5, 0.75, 1] }
      );
      s.list.forEach(function (el) {
        io.observe(el);
      });
    }

    send({ t: "deck_view" });

    function depth() {
      if (furthest <= sent) return;
      sent = furthest;
      send({ t: "deck_depth", d: furthest, m: total });
    }
    window.addEventListener("pagehide", depth);
    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") depth();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();

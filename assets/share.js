/* auction.wishwifi.com — 공유 바
   카카오톡 · 휴대폰 기본 공유 시트(navigator.share) · X(트위터) · 링크 복사
   외부 SDK/앱키 없이 Web Share API와 URL 인텐트만 사용합니다. */
(function () {
  'use strict';

  var DEFAULT_URL = 'https://auction.wishwifi.com/';
  var SHARE_TITLE = '경매온 | 법원경매·공매 통합 포털';
  var SHARE_TEXT = '전국 법원경매·온비드 공매 물건을 한 화면에. 매각기일 캘린더·권리분석·수익률 계산기까지 무료로 확인하세요.';

  function pageUrl(bar) {
    var attr = bar.getAttribute('data-share-url');
    if (attr && attr.length) return attr;
    /* 보고 있는 화면(검색 조건·물건 id 포함)을 그대로 공유한다 */
    if (typeof location !== 'undefined' && location.href) {
      return String(location.href).split('#')[0];
    }
    return DEFAULT_URL;
  }

  function pageTitle(bar) {
    var attr = bar.getAttribute('data-share-title');
    if (attr && attr.length) return attr;
    /* 물건 상세는 화면에 그려진 물건 제목과 최저가를 쓴다 */
    if (document.querySelector) {
      var h1 = document.querySelector('#item-head h1');
      var price = document.querySelector('#item-head .detail-head__price .price');
      if (h1 && h1.textContent && h1.textContent.trim().length) {
        var title = h1.textContent.trim();
        if (price && price.textContent && price.textContent.trim().length) {
          title += ' 최저가 ' + price.textContent.trim();
        }
        return title + ' — 경매온';
      }
    }
    if (document.title && document.title.length) return document.title;
    return SHARE_TITLE;
  }

  function toast(bar, message) {
    var el = bar.querySelector('.share-toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    /* hidden 해제 후 다음 프레임에 클래스를 붙여야 트랜지션이 동작합니다. */
    requestAnimationFrame(function () { el.classList.add('on'); });
    if (bar.__shareToastTimer) clearTimeout(bar.__shareToastTimer);
    bar.__shareToastTimer = setTimeout(function () {
      el.classList.remove('on');
      bar.__shareToastTimer = setTimeout(function () { el.hidden = true; }, 220);
    }, 2800);
  }

  function legacyCopy(text) {
    return new Promise(function (resolve, reject) {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.left = '0';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      var did = false;
      try {
        ta.select();
        ta.setSelectionRange(0, text.length);
        did = document.execCommand('copy');
      } catch (e) {
        did = false;
      }
      document.body.removeChild(ta);
      if (did) resolve(); else reject(new Error('copy-unavailable'));
    });
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).catch(function () { return legacyCopy(text); });
    }
    return legacyCopy(text);
  }

  function hasNativeShare() {
    return typeof navigator.share === 'function';
  }

  function shareData(bar, url) {
    return { title: pageTitle(bar), text: SHARE_TEXT, url: url };
  }

  function showFallback(bar) {
    var panel = bar.querySelector('.share-fallback');
    if (panel) panel.hidden = false;
  }

  function nativeShare(bar, url, opts) {
    var p;
    try {
      p = navigator.share(shareData(bar, url));
    } catch (e) {
      p = Promise.reject(e);
    }
    p.then(function () {
      /* 공유 시트가 닫힘. 실제 전송 여부는 알 수 없으므로 조용히 둡니다. */
    }).catch(function (err) {
      if (err && err.name === 'AbortError') return; /* 사용자가 취소 */
      copyText(url).then(function () {
        toast(bar, opts && opts.kakao
          ? '공유 창을 열 수 없어 링크를 복사했습니다. 카카오톡에 붙여넣어 보내세요.'
          : '공유 창을 열 수 없어 링크를 복사했습니다.');
        if (opts && opts.kakao) showFallback(bar);
      }).catch(function () {
        toast(bar, '이 브라우저에서는 자동 공유가 막혀 있습니다. 주소창의 링크를 복사해 주세요.');
      });
    });
  }

  function openX(bar, url) {
    var intent = 'https://twitter.com/intent/tweet?text=' + encodeURIComponent(SHARE_TEXT) +
      '&url=' + encodeURIComponent(url);
    window.open(intent, '_blank', 'noopener,noreferrer,width=600,height=640');
  }

  function handle(bar, kind) {
    var url = pageUrl(bar);
    if (kind === 'kakao') {
      if (hasNativeShare()) {
        nativeShare(bar, url, { kakao: true });
        return;
      }
      copyText(url).then(function () {
        showFallback(bar);
        toast(bar, '링크를 복사했습니다. 카카오톡에 붙여넣어 보내세요.');
      }).catch(function () {
        showFallback(bar);
        toast(bar, '주소창의 링크를 복사해 카카오톡에 보내 주세요.');
      });
      return;
    }
    if (kind === 'native') {
      if (hasNativeShare()) {
        nativeShare(bar, url, {});
        return;
      }
      copyText(url).then(function () {
        toast(bar, '링크가 복사되었습니다!');
      }).catch(function () {
        toast(bar, '주소창의 링크를 복사해 주세요.');
      });
      return;
    }
    if (kind === 'x') {
      openX(bar, url);
      return;
    }
    if (kind === 'copy') {
      copyText(url).then(function () {
        toast(bar, '링크가 복사되었습니다!');
      }).catch(function () {
        toast(bar, '복사가 막혀 있습니다. 주소창의 링크를 길게 눌러 복사해 주세요.');
      });
    }
  }

  function init() {
    var bars = document.querySelectorAll('[data-share-bar]');
    Array.prototype.forEach.call(bars, function (bar) {
      bar.addEventListener('click', function (ev) {
        var btn = ev.target.closest ? ev.target.closest('[data-share]') : null;
        if (!btn || !bar.contains(btn)) return;
        ev.preventDefault();
        handle(bar, btn.getAttribute('data-share'));
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();

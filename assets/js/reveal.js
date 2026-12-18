/* ============================================================
   Scroll reveal — one motion for every .reveal block.
   Self-contained: injects its own styles, so the page needs one
   <script> line and nothing else.
   Progressive enhancement: content is only hidden while this
   script is running, so it can never get stuck invisible.
   ============================================================ */
(function () {
  'use strict';

  var DUR = 420;          /* ms — one duration for everything */
  var STEP = 70;          /* ms between siblings in a group */
  var MAX_DELAY = 280;
  var DIST = 22;          /* px of travel */

  var doc = document.documentElement;
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  var io = null;

  /* The page already ships a .reveal utility that other rules force visible.
     These declarations win over it so the motion can actually run, and they
     only exist while the script is alive. */
  var CSS = ''
    + 'html.reveal-armed .reveal{opacity:0 !important;transform:translateY(' + DIST + 'px) !important;visibility:visible !important;}'
    + 'html.reveal-armed .reveal.reveal-long{transform:none !important;}'
    + 'html.reveal-armed .reveal.is-in{opacity:1 !important;transform:none !important;'
    +   'transition:opacity ' + DUR + 'ms cubic-bezier(.22,.61,.36,1),transform ' + DUR + 'ms cubic-bezier(.22,.61,.36,1) !important;'
    +   'transition-delay:var(--reveal-delay,0ms) !important;}'
    + '@media (prefers-reduced-motion: reduce){html.reveal-armed .reveal{opacity:1 !important;transform:none !important;transition:none !important;}}';

  function injectCSS() {
    var st = document.createElement('style');
    st.id = 'reveal-motion';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function enabled() {
    return ('IntersectionObserver' in window) && !(reduce && reduce.matches);
  }

  function delayFor(el) {
    var parent = el.parentElement;
    if (!parent) return 0;
    var kids = parent.children, seen = 0, idx = 0;
    for (var i = 0; i < kids.length; i++) {
      if (kids[i] === el) { idx = seen; break; }
      if (kids[i].classList && kids[i].classList.contains('reveal')) seen++;
    }
    return Math.min(idx * STEP, MAX_DELAY);
  }

  function inView(el) {
    var r = el.getBoundingClientRect();
    var h = window.innerHeight || doc.clientHeight || 0;
    return r.top < h * 0.94 && r.bottom > 0;
  }

  function arm(root) {
    if (!io) return;
    var nodes = (root || document).querySelectorAll('.reveal:not([data-reveal-ready])');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      el.setAttribute('data-reveal-ready', '1');
      if ((el.textContent || '').trim().length > 220) el.classList.add('reveal-long');
      el.style.setProperty('--reveal-delay', delayFor(el) + 'ms');
      if (inView(el)) {
        el.classList.add('is-in');   /* already on screen: no animation, no flash */
      } else {
        io.observe(el);
      }
    }
  }

  function start() {
    if (!enabled()) return;          /* reduced motion / no IO: leave the page exactly as it is */
    injectCSS();
    doc.classList.add('reveal-armed');

    io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        if (!e.isIntersecting) continue;
        e.target.classList.add('is-in');
        io.unobserve(e.target);
      }
    }, { threshold: 0.12, rootMargin: '0px 0px -6% 0px' });

    arm(document);
    window.__revealRefresh = function () { arm(document); };

    /* Content re-rendered later (language switch, admin data) is armed the same way. */
    var queued = false;
    var mo = new MutationObserver(function () {
      if (queued) return;
      queued = true;
      requestAnimationFrame(function () { queued = false; arm(document); });
    });
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();

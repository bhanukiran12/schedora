/* Schedora widget for booking pages and forms. Add to any website:
 *   Script:   <script src="https://schedora.in/embed.js" async></script>
 *   Inline:   <div data-schedora-inline="https://schedora.in/meet/your-team/intro-call"></div>
 *   Popup:    <a href="https://schedora.in/f/your-form" data-schedora-popup>Apply</a>
 *   Slide-in: <a href="https://schedora.in/f/your-form" data-schedora-slide>Apply</a>  (a panel from the side)
 *   Side tab: <div data-schedora-tab="https://schedora.in/f/your-form" data-label="Apply now"></div>  (an always-visible edge tab)
 * Booking pages (/meet/...) and published forms (/f/...) both work. Frames grow to fit their content.
 * When a form is submitted, the host page receives a "schedora:submitted" event on window with
 * event.detail = { form: "<form address name>" }. No answers are shared with the host page.
 * Or call Schedora.open(url) or Schedora.slide(url) from your own code. */
(function () {
  if (window.Schedora) return;
  var script = document.currentScript;
  var origin = script ? new URL(script.src).origin : location.origin;
  var frames = [];

  function isForm(parsed) { return parsed.pathname.indexOf('/f/') === 0; }

  // Booking pages use the /embed/ path; forms keep their address and add embed=1.
  function embedUrl(url) {
    var parsed = new URL(url, origin);
    if (isForm(parsed)) parsed.searchParams.set('embed', '1');
    else if (parsed.pathname.indexOf('/embed/') !== 0) parsed.pathname = '/embed' + parsed.pathname;
    return parsed.href;
  }

  function titleFor(url) { return isForm(new URL(url, origin)) ? 'Form' : 'Schedule a meeting'; }

  function frame(url, height) {
    var iframe = document.createElement('iframe');
    iframe.src = embedUrl(url);
    iframe.title = titleFor(url);
    iframe.loading = 'lazy';
    iframe.style.cssText = 'width:100%;border:0;display:block;min-height:' + (height || 680) + 'px;';
    frames.push(iframe);
    return iframe;
  }

  // Shared by the popup and the slide-in: a dialog over the page that Escape, the close button or a
  // click outside dismisses, returning focus to whatever opened it.
  function overlayWith(url, panelStyle, overlayStyle, height) {
    var overlay = document.createElement('div');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', titleFor(url));
    overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:flex;' + overlayStyle;
    var panel = document.createElement('div');
    panel.style.cssText = 'background:#fff;overflow:auto;position:relative;' + panelStyle;
    var close = document.createElement('button');
    close.type = 'button';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Close');
    close.style.cssText = 'position:absolute;top:8px;right:12px;font-size:28px;line-height:1;border:0;background:none;cursor:pointer;color:#182e28;z-index:1;';
    var opener = document.activeElement;
    function dismiss() { overlay.remove(); document.removeEventListener('keydown', onKey); if (opener && opener.focus) opener.focus(); }
    function onKey(event) { if (event.key === 'Escape') dismiss(); }
    close.addEventListener('click', dismiss);
    overlay.addEventListener('click', function (event) { if (event.target === overlay) dismiss(); });
    document.addEventListener('keydown', onKey);
    panel.appendChild(close);
    panel.appendChild(frame(url, height));
    overlay.appendChild(panel);
    document.body.appendChild(overlay);
    close.focus();
  }

  function open(url) {
    overlayWith(url, 'border-radius:14px;width:100%;max-width:1000px;max-height:92vh;', 'align-items:center;justify-content:center;padding:16px;', 640);
  }

  function slide(url) {
    overlayWith(url, 'width:100%;max-width:520px;height:100%;box-shadow:-8px 0 24px rgba(0,0,0,.2);', 'justify-content:flex-end;', 600);
  }

  // An always-visible tab on the right edge that opens the slide-in. data-color sets its colour.
  function sideTab(element) {
    var url = element.getAttribute('data-schedora-tab');
    var tab = document.createElement('button');
    tab.type = 'button';
    tab.textContent = element.getAttribute('data-label') || 'Open form';
    var color = /^#[0-9a-fA-F]{6}$/.test(element.getAttribute('data-color') || '') ? element.getAttribute('data-color') : '#1f4d3a';
    tab.style.cssText = 'position:fixed;right:0;top:50%;transform:translateY(-50%) rotate(180deg);writing-mode:vertical-rl;z-index:2147482999;padding:14px 10px;border:0;border-radius:0 8px 8px 0;background:' + color + ';color:#fff;font:600 15px/1.2 system-ui,sans-serif;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.2);';
    tab.addEventListener('click', function () { slide(url); });
    element.appendChild(tab);
  }

  window.addEventListener('message', function (event) {
    if (event.origin !== origin || !event.data) return;
    // Pages report their height so inline frames grow without inner scroll bars.
    if (event.data.type === 'schedora:height') {
      frames.forEach(function (iframe) { if (iframe.contentWindow === event.source) iframe.style.height = Math.max(400, event.data.height + 24) + 'px'; });
    } else if (event.data.type === 'schedora:submitted' && typeof event.data.form === 'string') {
      var detail = { form: event.data.form.slice(0, 120) };
      var custom;
      try { custom = new CustomEvent('schedora:submitted', { detail: detail }); }
      catch (error) { custom = document.createEvent('CustomEvent'); custom.initCustomEvent('schedora:submitted', false, false, detail); }
      window.dispatchEvent(custom);
    }
  });

  function bind(selector, handler) {
    Array.prototype.forEach.call(document.querySelectorAll(selector), function (element) {
      if (element.dataset.schedoraReady) return;
      element.dataset.schedoraReady = '1';
      handler(element);
    });
  }

  function init() {
    bind('[data-schedora-inline]', function (element) { element.appendChild(frame(element.getAttribute('data-schedora-inline'))); });
    bind('[data-schedora-popup]', function (element) { element.addEventListener('click', function (event) { event.preventDefault(); open(element.getAttribute('href') || element.getAttribute('data-schedora-popup')); }); });
    bind('[data-schedora-slide]', function (element) { element.addEventListener('click', function (event) { event.preventDefault(); slide(element.getAttribute('href') || element.getAttribute('data-schedora-slide')); }); });
    bind('[data-schedora-tab]', sideTab);
  }

  window.Schedora = { open: open, slide: slide, init: init };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();

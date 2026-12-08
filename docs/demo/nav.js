// Step navigation. A classic script, so the step list works even where modules or WebAssembly do not.
// Steps 0 and 8 are static HTML in the page, so they show at once; steps 1 to 7 wait for the engine.
(function () {
  var steps = Array.prototype.slice.call(document.querySelectorAll("#steps .step"));
  var first = +steps[0].dataset.step, last = +steps[steps.length - 1].dataset.step;
  var current = null;
  var engine = "loading";   // "loading" | "ready" | "fatal"
  var listeners = [];
  var $ = function (id) { return document.getElementById(id); };

  /** Which stage panel shows: a static panel (steps 0 and 8), or the engine's loading, error or view panel. */
  var STATIC = { 0: "stage-connect", 8: "stage-takeaway" };
  function panes() {
    var still = STATIC.hasOwnProperty(current);
    Object.keys(STATIC).forEach(function (k) { $(STATIC[k]).hidden = +k !== current; });
    $("stage-loading").hidden = still || engine !== "loading";
    $("stage-fatal").hidden = still || engine !== "fatal";
    $("stage-view").hidden = still || engine !== "ready";
  }

  function go(n, opts) {
    n = Math.max(first, Math.min(last, n));
    if (n === current && !(opts && opts.force)) return;
    current = n;
    steps.forEach(function (li) {
      var on = +li.dataset.step === n;
      li.classList.toggle("active", on);
      li.querySelector(".step-head").setAttribute("aria-expanded", on ? "true" : "false");
      li.querySelector(".step-head").setAttribute("aria-current", on ? "step" : "false");
    });
    $("prev").disabled = n === first;
    $("next").disabled = n === last;
    if (!(opts && opts.fromHash)) history.replaceState(null, "", "#step-" + n);
    var li = steps[n - first];
    if (li.scrollIntoView) li.scrollIntoView({ block: "nearest" });
    panes();
    listeners.forEach(function (f) { f(n); });
  }

  steps.forEach(function (li) {
    li.querySelector(".step-head").addEventListener("click", function () { go(+li.dataset.step); });
  });
  $("prev").addEventListener("click", function () { go(current - 1); });
  $("next").addEventListener("click", function () { go(current + 1); });
  var ask = $("tk-ask");
  if (ask) ask.addEventListener("click", function () { go(7); $("steps").querySelector('[data-step="7"] .step-head').focus(); });
  document.addEventListener("keydown", function (e) {
    var t = e.target;
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.tagName === "SELECT" || t.isContentEditable)) return;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); go(current + 1); }
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); go(current - 1); }
  });

  window.demoNav = {
    go: go,
    current: function () { return current; },
    onChange: function (f) { listeners.push(f); if (current !== null) f(current); },
    /** The engine has loaded: steps 1 to 7 can draw, and step 8 can fill in its numbers. */
    ready: function () { engine = "ready"; panes(); }
  };
  window.demoFatal = function (reason) {
    engine = "fatal";
    panes();
    if (reason) $("fatal-reason").textContent =
      reason + " This page runs the Relate engine in a Web Worker with WebAssembly, so it must be served over http.";
    var note = $("tk-note");
    if (note) note.textContent = "Relate is not running here, so these stay empty. Serve the page over http to see them.";
    var s = $("status-text");
    if (s) s.textContent = "Relate is not running";
    $("status").classList.add("bad");
  };

  var m = /^#step-(\d)$/.exec(location.hash);
  go(m ? +m[1] : first, { fromHash: true });
})();

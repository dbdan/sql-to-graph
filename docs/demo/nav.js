// Step navigation. A classic script, so the step list works even where modules or WebAssembly do not.
// Step 0 is static HTML in the page, so it shows at once; steps 1 to 7 wait for the engine.
(function () {
  var steps = Array.prototype.slice.call(document.querySelectorAll("#steps .step"));
  var first = +steps[0].dataset.step, last = +steps[steps.length - 1].dataset.step;
  var current = null;
  var engine = "loading";   // "loading" | "ready" | "fatal"
  var listeners = [];
  var $ = function (id) { return document.getElementById(id); };

  /** Which stage panel shows: step 0's static panel, or the engine's loading, error or view panel. */
  function panes() {
    var zero = current === first;
    $("stage-connect").hidden = !zero;
    $("stage-loading").hidden = zero || engine !== "loading";
    $("stage-fatal").hidden = zero || engine !== "fatal";
    $("stage-view").hidden = zero || engine !== "ready";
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
    /** The engine has loaded: steps 1 to 7 can draw. */
    ready: function () { engine = "ready"; panes(); }
  };
  window.demoFatal = function (reason) {
    engine = "fatal";
    panes();
    if (reason) $("fatal-reason").textContent =
      reason + " This page runs the Relate engine in a Web Worker with WebAssembly, so it must be served over http.";
    var s = $("status-text");
    if (s) s.textContent = "Relate is not running";
    $("status").classList.add("bad");
  };

  var m = /^#step-(\d)$/.exec(location.hash);
  go(m ? +m[1] : first, { fromHash: true });
})();

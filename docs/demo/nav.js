// Step navigation. A classic script, so the step list works even where modules or WebAssembly do not.
(function () {
  var steps = Array.prototype.slice.call(document.querySelectorAll("#steps .step"));
  var current = 0;
  var listeners = [];

  function go(n, opts) {
    n = Math.max(1, Math.min(steps.length, n));
    if (n === current && !(opts && opts.force)) return;
    current = n;
    steps.forEach(function (li, i) {
      var on = i + 1 === n;
      li.classList.toggle("active", on);
      li.querySelector(".step-head").setAttribute("aria-expanded", on ? "true" : "false");
      li.querySelector(".step-head").setAttribute("aria-current", on ? "step" : "false");
    });
    document.getElementById("prev").disabled = n === 1;
    document.getElementById("next").disabled = n === steps.length;
    if (!(opts && opts.fromHash)) history.replaceState(null, "", "#step-" + n);
    var li = steps[n - 1];
    if (li.scrollIntoView) li.scrollIntoView({ block: "nearest" });
    listeners.forEach(function (f) { f(n); });
  }

  steps.forEach(function (li, i) {
    li.querySelector(".step-head").addEventListener("click", function () { go(i + 1); });
  });
  document.getElementById("prev").addEventListener("click", function () { go(current - 1); });
  document.getElementById("next").addEventListener("click", function () { go(current + 1); });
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
    onChange: function (f) { listeners.push(f); if (current) f(current); }
  };
  window.demoFatal = function (reason) {
    document.getElementById("stage-loading").hidden = true;
    document.getElementById("stage-view").hidden = true;
    var box = document.getElementById("stage-fatal");
    box.hidden = false;
    if (reason) document.getElementById("fatal-reason").textContent =
      reason + " This page runs the Relate engine in a Web Worker with WebAssembly, so it must be served over http.";
    var s = document.getElementById("status-text");
    if (s) s.textContent = "Relate is not running";
    document.getElementById("status").classList.add("bad");
  };

  var m = /^#step-(\d)$/.exec(location.hash);
  go(m ? +m[1] : 1, { fromHash: true });
})();

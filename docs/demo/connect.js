// Step 0. The cards are static HTML; this script adds two things read from files:
// Relate's logo, inserted from brand/relate-lockup.svg exactly as the file has it (its colour and
// the hidden "by neo4j" line are set in style.css), and the repo's .mcp.json, from meta.json.
(function () {
  var base = document.currentScript.src;
  var logo = document.getElementById("relate-logo");
  fetch(new URL("brand/relate-lockup.svg", base))
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.text(); })
    .then(function (svg) {
      var doc = new DOMParser().parseFromString(svg, "image/svg+xml");
      var root = doc.documentElement;
      if (root.nodeName !== "svg") throw new Error("not an svg");
      logo.replaceChildren(document.importNode(root, true));
      logo.classList.add("has-mark");
    })
    .catch(function () { logo.textContent = "Relate"; });   // file:// pages cannot fetch: the name, as plain text

  fetch(new URL("meta.json", base))
    .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(function (meta) {
      if (!meta.mcp_json) return;
      var box = document.getElementById("mcp-json");
      box.querySelector("pre").textContent = meta.mcp_json.trim();
      box.hidden = false;
    })
    .catch(function () {});
})();

// Pack the six cards into three columns without gaps under the short ones. DOM order stays 1 to 6.
(function () {
  var grid = document.querySelector(".ways");
  if (!grid || typeof ResizeObserver !== "function") return;
  var cards = Array.prototype.slice.call(grid.children);
  function pack() {
    var cols = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
    if (cols < 2) { grid.classList.remove("packed"); cards.forEach(function (c) { c.style.gridRowEnd = c.style.gridColumn = ""; }); return; }
    grid.classList.add("packed");
    cards.forEach(function (c, i) {
      c.style.gridColumn = String(i % cols + 1);
      c.style.gridRowEnd = "span " + Math.ceil(c.getBoundingClientRect().height + 12);
    });
  }
  var ro = new ResizeObserver(function () { requestAnimationFrame(pack); });
  ro.observe(grid);
  cards.forEach(function (c) { ro.observe(c); });
  pack();
})();

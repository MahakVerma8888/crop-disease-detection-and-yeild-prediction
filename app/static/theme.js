(function () {
  try {
    var t = localStorage.getItem("seedily-theme");
    if (t === "light" || t === "dark") document.documentElement.setAttribute("data-theme", t);
  } catch (e) {}
})();

/* Theme switch button: any element with data-theme-toggle flips dark/light. */
document.addEventListener("DOMContentLoaded", function () {
  var root = document.documentElement;
  var current = function () { return root.getAttribute("data-theme") === "light" ? "light" : "dark"; };
  var buttons = document.querySelectorAll("[data-theme-toggle]");
  var paint = function () {
    var light = current() === "light";
    buttons.forEach(function (b) {
      b.setAttribute("aria-pressed", String(light));
      b.setAttribute("aria-label", light ? "Switch to dark steel theme" : "Switch to light steel theme");
      b.title = light ? "Switch to dark theme" : "Switch to light theme";
    });
  };
  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      var next = current() === "light" ? "dark" : "light";
      root.setAttribute("data-theme", next);
      try { localStorage.setItem("seedily-theme", next); } catch (e) {}
      paint();
    });
  });
  paint();
});

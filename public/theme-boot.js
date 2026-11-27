// Night or Day before the first paint (src/lib/theme.ts). Loaded from the
// document head as a file because the CSP allows scripts from 'self' only.
// Keep "ds-theme" and the two colours in step with src/lib/theme.ts.
(function () {
  try {
    var night = localStorage.getItem("ds-theme") !== "day";
    document.documentElement.classList.toggle("dark", night);
    var m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", night ? "#070b17" : "#eef2fc");
  } catch (_) {
    document.documentElement.classList.add("dark");
  }
})();

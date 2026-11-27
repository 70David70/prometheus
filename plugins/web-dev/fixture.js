// plugins/web-dev/fixture.js
// Fixture logic for phase 3 debugger tests. An EXTERNAL script so line numbers and
// source context are exact (inline scripts have document-relative offsets).
function computeTotal(items) {
  var total = 0;
  var taxRate = 0.2;
  for (var i = 0; i < items.length; i++) { total += items[i].price; }
  var marked = total * 2; // BREAKPOINT-TARGET
  throw new Error('fixture-calc-error: total=' + total);
}
document.getElementById('calc').addEventListener('click', function () {
  computeTotal([{ price: 10 }, { price: 5 }]);
});
document.getElementById('loop').addEventListener('click', function () {
  for (var i = 0; i < 30; i++) setTimeout(function () { throw new Error('fixture-loop-error'); }, 0);
});
// Block-scope case: let/const inside a for-of live in a 'block' scope, not 'local'.
function blockScopeCase() {
  const rows = [{ id: 1, amount: 7 }];
  for (const row of rows) {
    const doubled = row.amount * 2;
    throw new Error('fixture-block-error: doubled=' + doubled);
  }
}
document.getElementById('block').addEventListener('click', function () { blockScopeCase(); });
document.getElementById('add-item').addEventListener('click', function () {
  var el = document.getElementById('cart-count');
  el.textContent = String(Number(el.textContent) + 1);
});
const assert = require("assert");
const game = require("./game.js");

function cloneDir(dir) {
  return { x: dir.x, y: dir.y };
}

let s = game.createGame(() => 0);
assert.strictEqual(s.status, "ready");
assert.strictEqual(s.snake.length, 3);
assert.deepStrictEqual(s.snake[0], { x: 9, y: 10 });
assert.deepStrictEqual(s.food, { x: 0, y: 0 });

assert.strictEqual(game.changeDirection(s, "left"), false);
assert.strictEqual(game.changeDirection(s, "up"), true);
assert.deepStrictEqual(s.pendingDir, game.DIRECTIONS.up);

s = game.createGame(() => 0);
s.status = "running";
s.food = { x: 10, y: 10 };
game.changeDirection(s, "right");
game.step(s);
assert.deepStrictEqual(s.snake[0], { x: 10, y: 10 });
assert.strictEqual(s.snake.length, 4);
assert.strictEqual(s.score, 10);
assert.notDeepStrictEqual(s.food, { x: 10, y: 10 });

s = game.createGame(() => 0);
s.status = "running";
s.food = { x: 100, y: 100 };
game.changeDirection(s, "up");
game.changeDirection(s, "left");
assert.deepStrictEqual(s.pendingDir, game.DIRECTIONS.up);
game.step(s);
assert.strictEqual(s.status, "running");
assert.deepStrictEqual(s.snake[0], { x: 9, y: 9 });

s = game.createGame(() => 0);
s.status = "running";
s.food = { x: 100, y: 100 };
s.pendingDir = cloneDir(game.DIRECTIONS.up);
for (let i = 0; i < 11; i += 1) {
  game.step(s);
}
assert.strictEqual(s.status, "lost");

s = game.createGame(() => 0);
s.status = "running";
s.food = { x: 100, y: 100 };
s.snake = [
  { x: 5, y: 5 },
  { x: 5, y: 6 },
  { x: 6, y: 6 },
  { x: 6, y: 5 }
];
s.pendingDir = cloneDir(game.DIRECTIONS.down);
game.step(s);
assert.strictEqual(s.status, "lost");

s = game.createGame(() => 0);
s.status = "running";
s.food = { x: 5, y: 4 };
s.snake = [
  { x: 5, y: 5 },
  { x: 5, y: 6 },
  { x: 6, y: 6 },
  { x: 6, y: 5 }
];
s.pendingDir = cloneDir(game.DIRECTIONS.up);
game.step(s);
assert.strictEqual(s.status, "running");
assert.deepStrictEqual(s.snake[0], { x: 5, y: 4 });
assert.strictEqual(s.snake.length, 5);
assert.strictEqual(s.score, 10);

const allCells = [];
for (let y = 0; y < game.ROWS; y += 1) {
  for (let x = 0; x < game.COLS; x += 1) {
    allCells.push({ x: x, y: y });
  }
}
assert.strictEqual(game.placeFood(allCells, () => 0), null);

const missing = { x: game.COLS - 1, y: game.ROWS - 1 };
const head = { x: game.COLS - 2, y: game.ROWS - 1 };
const body = allCells.filter(function (p) {
  return !((p.x === missing.x && p.y === missing.y) || (p.x === head.x && p.y === head.y));
});

s = game.createGame(() => 0);
s.status = "running";
s.snake = [head].concat(body);
s.food = missing;
s.dir = cloneDir(game.DIRECTIONS.right);
s.pendingDir = cloneDir(game.DIRECTIONS.right);
game.step(s);
assert.strictEqual(s.status, "won");
assert.strictEqual(s.snake.length, game.COLS * game.ROWS);

console.log("All Snake core tests passed.");
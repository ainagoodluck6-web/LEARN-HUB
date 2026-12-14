const test = require("node:test");
const assert = require("node:assert/strict");
const calculator = require("./asset/calculator-core");

test("evaluates expressions, powers, roots, logarithms, angles, and scientific notation", () => {
  assert.equal(calculator.evaluateExpression("2^3 + √(16) + log(100)", "deg"), 14);
  assert.ok(Math.abs(calculator.evaluateExpression("sin(30)", "deg") - 0.5) < 1e-12);
  assert.equal(calculator.evaluateExpression("sin(pi/2)", "rad"), 1);
  assert.equal(calculator.evaluateExpression("1.2e3 + x^2", "rad", { x: 3 }), 1209);
  assert.throws(() => calculator.evaluateExpression("x+1"), /variable x/);
});

test("calculates matrix operations and rejects incompatible matrices", () => {
  const matrixA = calculator.parseMatrix("1, 2\n3, 4");
  const matrixB = calculator.parseMatrix("5, 6\n7, 8");
  assert.deepEqual(calculator.calculateMatrix(matrixA, matrixB, "add"), [[6, 8], [10, 12]]);
  assert.equal(calculator.calculateMatrix(matrixA, null, "determinant"), -2);
  const matrixInverse = calculator.calculateMatrix(matrixA, null, "inverse");
  assert.ok(Math.abs(matrixInverse[0][0] + 2) < 1e-12);
  assert.ok(Math.abs(matrixInverse[0][1] - 1) < 1e-12);
  assert.ok(Math.abs(matrixInverse[1][0] - 1.5) < 1e-12);
  assert.ok(Math.abs(matrixInverse[1][1] + 0.5) < 1e-12);
  assert.throws(() => calculator.calculateMatrix(matrixA, [[1], [2], [3]], "add"), /same size/);
});

test("converts signed integers among supported number bases", () => {
  assert.deepEqual(calculator.convertIntegerBase("255", 10, 16), { decimal: "255", converted: "FF" });
  assert.deepEqual(calculator.convertIntegerBase("-1010", 2, 8), { decimal: "-10", converted: "-12" });
  assert.throws(() => calculator.convertIntegerBase("102", 2, 10), /valid digit/);
});

test("calculates descriptive statistics and event probability", () => {
  const result = calculator.calculateStatistics([1, 2, 2, 3]);
  assert.equal(result.mean, 2);
  assert.equal(result.median, 2);
  assert.deepEqual(result.modes, [2]);
  assert.equal(result.populationVariance, 0.5);
  assert.deepEqual(calculator.calculateProbability(3, 8), { ratio: 0.375, percentage: 37.5 });
  assert.throws(() => calculator.calculateProbability(9, 8), /favorable outcomes/);
});

test("performs exact fraction arithmetic and simplifies results", () => {
  assert.deepEqual(calculator.calculateFraction("1", "2", "add", "1", "3"), {
    numerator: "5",
    denominator: "6",
    decimal: 5 / 6
  });
  assert.deepEqual(calculator.calculateFraction("6", "-8", "simplify", "0", "1"), {
    numerator: "-3",
    denominator: "4",
    decimal: -0.75
  });
  assert.throws(() => calculator.calculateFraction("1", "2", "divide", "0", "7"), /zero fraction/);
});

test("converts between decimal and scientific notation", () => {
  const decimal = calculator.convertScientificNotation("0.00042");
  assert.equal(decimal.decimal, "0.00042");
  assert.equal(decimal.scientific, "4.200000 × 10^-4");
  const scientific = calculator.convertScientificNotation("4.2 × 10^-4");
  assert.equal(scientific.value, 0.00042);
  assert.equal(scientific.decimal, "0.00042");
});

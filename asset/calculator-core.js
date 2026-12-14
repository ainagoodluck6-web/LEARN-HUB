(function installCalculatorCore(root, factory) {
  const calculatorCore = factory();
  if (typeof module === "object" && module.exports) module.exports = calculatorCore;
  if (root) root.LearnHubCalculatorCore = calculatorCore;
})(typeof globalThis === "undefined" ? this : globalThis, function createCalculatorCore() {
  "use strict";

  const ALLOWED_IDENTIFIERS = new Set([
    "x", "pi", "e", "sin", "cos", "tan", "asin", "acos", "atan",
    "log", "ln", "sqrt", "cbrt", "abs", "exp", "factorial"
  ]);
  const MATRIX_LIMIT = 6;

  function factorial(value) {
    if (!Number.isInteger(value) || value < 0 || value > 170) {
      throw new Error("Factorial requires a whole number from 0 to 170.");
    }
    let result = 1;
    for (let index = 2; index <= value; index += 1) result *= index;
    return result;
  }

  function evaluateExpression(source, angleMode, variables) {
    let expression = String(source || "").trim();
    const graphVariables = variables || {};
    const mode = angleMode === "rad" ? "rad" : "deg";
    if (!expression) throw new Error("Enter an expression.");

    expression = expression
      .replace(/[×]/g, "*")
      .replace(/[÷]/g, "/")
      .replace(/[−–]/g, "-")
      .replace(/(\d+(?:\.\d*)?|\.\d+)[eE]([+-]?\d+)/g, "($1*10^($2))")
      .replace(/sin⁻¹/gi, "asin")
      .replace(/cos⁻¹/gi, "acos")
      .replace(/tan⁻¹/gi, "atan")
      .replace(/√\(/g, "sqrt(")
      .replace(/∛\(/g, "cbrt(")
      .replace(/π/g, "pi")
      .replace(/²/g, "^2")
      .replace(/³/g, "^3")
      .replace(/(\d+(?:\.\d*)?|\.\d+)!/g, "factorial($1)")
      .replace(/\b(SIN|COS|TAN|ASIN|ACOS|ATAN|LOG|LN|SQRT|CBRT|ABS|EXP|PI|E)\b/gi, match => match.toLowerCase());

    expression = expression.replace(
      /(\d|\)|\bpi\b|\be\b|\bx\b)(?=(?:\(|pi\b|e\b|x\b|sin\(|cos\(|tan\(|asin\(|acos\(|atan\(|sqrt\(|cbrt\(|log\(|ln\(|abs\(|exp\())/gi,
      "$1*"
    );

    if (!/^[0-9A-Za-z_+\-*/^().,%\s]*$/.test(expression)) {
      throw new Error("Expression contains an unsupported character.");
    }
    const identifiers = expression.match(/[A-Za-z_][A-Za-z0-9_]*/g) || [];
    if (identifiers.some(identifier => !ALLOWED_IDENTIFIERS.has(identifier.toLowerCase()))) {
      throw new Error("Expression contains an unsupported function or variable.");
    }
    if (identifiers.some(identifier => identifier.toLowerCase() === "x") && !Number.isFinite(graphVariables.x)) {
      throw new Error("The variable x is available only in graphing mode.");
    }

    // Compile only the allowlisted arithmetic grammar above; no other identifiers or characters pass.
    const toRadians = value => mode === "deg" ? value * Math.PI / 180 : value;
    const fromRadians = value => mode === "deg" ? value * 180 / Math.PI : value;
    const names = [
      "x", "pi", "e", "sin", "cos", "tan", "asin", "acos", "atan",
      "log", "ln", "sqrt", "cbrt", "abs", "exp", "factorial"
    ];
    const helpers = [
      graphVariables.x,
      Math.PI,
      Math.E,
      value => Math.sin(toRadians(value)),
      value => Math.cos(toRadians(value)),
      value => Math.tan(toRadians(value)),
      value => fromRadians(Math.asin(value)),
      value => fromRadians(Math.acos(value)),
      value => fromRadians(Math.atan(value)),
      value => Math.log10(value),
      value => Math.log(value),
      value => Math.sqrt(value),
      value => Math.cbrt(value),
      value => Math.abs(value),
      value => Math.exp(value),
      factorial
    ];

    try {
      const calculate = new Function(...names, `"use strict"; return (${expression.replace(/\^/g, "**")});`);
      const result = calculate(...helpers);
      if (!Number.isFinite(result)) throw new Error("Expression has no finite result.");
      return result;
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Expression ")) throw error;
      throw new Error("Check the expression and try again.");
    }
  }

  function parseMatrix(source) {
    const rows = String(source || "").trim().split(/[;\n]+/)
      .map(row => row.trim())
      .filter(Boolean)
      .map(row => row.split(/[,\s]+/).filter(Boolean).map(Number));
    if (!rows.length || rows.some(row => !row.length || row.some(value => !Number.isFinite(value)))) {
      throw new Error("Enter matrix rows as numbers separated by commas or spaces.");
    }
    if (rows.length > MATRIX_LIMIT || rows[0].length > MATRIX_LIMIT) {
      throw new Error(`Matrices can be up to ${MATRIX_LIMIT} rows by ${MATRIX_LIMIT} columns.`);
    }
    if (rows.some(row => row.length !== rows[0].length)) {
      throw new Error("Every matrix row must have the same number of columns.");
    }
    return rows;
  }

  function determinant(matrix) {
    const size = matrix.length;
    if (!size || matrix.some(row => row.length !== size)) throw new Error("Determinant requires a square matrix.");
    const work = matrix.map(row => row.slice());
    let result = 1;
    for (let column = 0; column < size; column += 1) {
      let pivot = column;
      for (let row = column + 1; row < size; row += 1) {
        if (Math.abs(work[row][column]) > Math.abs(work[pivot][column])) pivot = row;
      }
      if (Math.abs(work[pivot][column]) < 1e-12) return 0;
      if (pivot !== column) {
        [work[pivot], work[column]] = [work[column], work[pivot]];
        result *= -1;
      }
      const pivotValue = work[column][column];
      result *= pivotValue;
      for (let row = column + 1; row < size; row += 1) {
        const factor = work[row][column] / pivotValue;
        for (let index = column + 1; index < size; index += 1) {
          work[row][index] -= factor * work[column][index];
        }
      }
    }
    return result;
  }

  function inverse(matrix) {
    const size = matrix.length;
    if (!size || matrix.some(row => row.length !== size)) throw new Error("Inverse requires a square matrix.");
    const work = matrix.map((row, index) => row.slice().concat(
      row.map((_, column) => index === column ? 1 : 0)
    ));
    for (let column = 0; column < size; column += 1) {
      let pivot = column;
      for (let row = column + 1; row < size; row += 1) {
        if (Math.abs(work[row][column]) > Math.abs(work[pivot][column])) pivot = row;
      }
      if (Math.abs(work[pivot][column]) < 1e-12) throw new Error("This matrix is singular and has no inverse.");
      [work[pivot], work[column]] = [work[column], work[pivot]];
      const pivotValue = work[column][column];
      work[column] = work[column].map(value => value / pivotValue);
      for (let row = 0; row < size; row += 1) {
        if (row === column) continue;
        const factor = work[row][column];
        work[row] = work[row].map((value, index) => value - factor * work[column][index]);
      }
    }
    return work.map(row => row.slice(size));
  }

  function calculateMatrix(sourceA, sourceB, operation) {
    const a = Array.isArray(sourceA) ? sourceA : parseMatrix(sourceA);
    if (operation === "determinant") return determinant(a);
    if (operation === "inverse") return inverse(a);
    const b = Array.isArray(sourceB) ? sourceB : parseMatrix(sourceB);
    if (operation === "add" || operation === "subtract") {
      if (a.length !== b.length || a[0].length !== b[0].length) {
        throw new Error("Addition and subtraction require matrices of the same size.");
      }
      const sign = operation === "add" ? 1 : -1;
      return a.map((row, rowIndex) => row.map(
        (value, columnIndex) => value + sign * b[rowIndex][columnIndex]
      ));
    }
    if (operation === "multiply") {
      if (a[0].length !== b.length) throw new Error("The columns in Matrix A must match the rows in Matrix B.");
      return a.map(row => b[0].map((_, columnIndex) =>
        row.reduce((sum, value, index) => sum + value * b[index][columnIndex], 0)
      ));
    }
    throw new Error("Choose a supported matrix operation.");
  }

  function convertIntegerBase(source, sourceBase, targetBase) {
    const allowedBases = new Set([2, 8, 10, 16]);
    if (!allowedBases.has(sourceBase) || !allowedBases.has(targetBase)) {
      throw new Error("Choose base 2, 8, 10, or 16.");
    }
    let input = String(source || "").trim().replace(/_/g, "");
    if (!input) throw new Error("Enter an integer to convert.");
    let sign = 1n;
    if (input[0] === "-" || input[0] === "+") {
      if (input[0] === "-") sign = -1n;
      input = input.slice(1);
    }
    const prefixes = { 2: /^0b/i, 8: /^0o/i, 16: /^0x/i };
    if (prefixes[sourceBase] && prefixes[sourceBase].test(input)) input = input.slice(2);
    if (!input) throw new Error("Enter digits for the selected source base.");

    const digits = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let value = 0n;
    for (const character of input.toUpperCase()) {
      const digit = digits.indexOf(character);
      if (digit < 0 || digit >= sourceBase) {
        throw new Error(`"${character}" is not a valid digit in base ${sourceBase}.`);
      }
      value = value * BigInt(sourceBase) + BigInt(digit);
    }
    value *= sign;
    return { decimal: value.toString(10), converted: value.toString(targetBase).toUpperCase() };
  }

  function greatestCommonDivisor(left, right) {
    let a = left < 0n ? -left : left;
    let b = right < 0n ? -right : right;
    while (b !== 0n) [a, b] = [b, a % b];
    return a;
  }

  function normalizeFraction(numerator, denominator) {
    if (denominator === 0n) throw new Error("A fraction denominator cannot be zero.");
    if (denominator < 0n) {
      numerator = -numerator;
      denominator = -denominator;
    }
    const divisor = greatestCommonDivisor(numerator, denominator) || 1n;
    return { numerator: numerator / divisor, denominator: denominator / divisor };
  }

  function calculateFraction(aNumerator, aDenominator, operation, bNumerator, bDenominator) {
    let numerator = BigInt(aNumerator);
    let denominator = BigInt(aDenominator);
    if (operation !== "simplify") {
      const otherNumerator = BigInt(bNumerator);
      const otherDenominator = BigInt(bDenominator);
      if (otherDenominator === 0n) throw new Error("A fraction denominator cannot be zero.");
      if (operation === "add") {
        numerator = numerator * otherDenominator + otherNumerator * denominator;
        denominator *= otherDenominator;
      } else if (operation === "subtract") {
        numerator = numerator * otherDenominator - otherNumerator * denominator;
        denominator *= otherDenominator;
      } else if (operation === "multiply") {
        numerator *= otherNumerator;
        denominator *= otherDenominator;
      } else if (operation === "divide") {
        if (otherNumerator === 0n) throw new Error("Cannot divide by a zero fraction.");
        numerator *= otherDenominator;
        denominator *= otherNumerator;
      } else {
        throw new Error("Choose a supported fraction operation.");
      }
    }
    const result = normalizeFraction(numerator, denominator);
    const decimal = Number(result.numerator) / Number(result.denominator);
    return {
      numerator: result.numerator.toString(),
      denominator: result.denominator.toString(),
      decimal: Number.isFinite(decimal) ? decimal : null
    };
  }

  function calculateStatistics(values) {
    if (!Array.isArray(values) || !values.length || values.some(value => !Number.isFinite(value))) {
      throw new Error("Enter at least one valid number.");
    }
    if (values.length > 10000) throw new Error("Enter no more than 10,000 data points at a time.");
    const sorted = values.slice().sort((a, b) => a - b);
    const sum = values.reduce((total, value) => total + value, 0);
    const mean = sum / values.length;
    const middle = Math.floor(sorted.length / 2);
    const median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
    const counts = new Map();
    values.forEach(value => counts.set(value, (counts.get(value) || 0) + 1));
    const highestCount = Math.max(...counts.values());
    const modes = highestCount === 1 ? [] : [...counts.entries()]
      .filter(([, count]) => count === highestCount)
      .map(([value]) => value)
      .sort((a, b) => a - b);
    const variance = values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length;
    return {
      count: values.length,
      sum,
      mean,
      median,
      modes,
      range: sorted[sorted.length - 1] - sorted[0],
      populationVariance: variance,
      populationStandardDeviation: Math.sqrt(variance)
    };
  }

  function calculateProbability(favorable, total) {
    if (!Number.isFinite(favorable) || !Number.isFinite(total) || total <= 0 || favorable < 0 || favorable > total) {
      throw new Error("Use counts where 0 ≤ favorable outcomes ≤ total outcomes, and total is greater than 0.");
    }
    return { ratio: favorable / total, percentage: favorable / total * 100 };
  }

  function expandScientific(value) {
    const source = String(value);
    if (!/[eE]/.test(source)) return source;
    const [mantissa, exponentText] = source.toLowerCase().split("e");
    const exponent = Number(exponentText);
    const negative = mantissa.startsWith("-");
    const unsigned = mantissa.replace(/^[+-]/, "");
    const [whole, fraction = ""] = unsigned.split(".");
    const digits = whole + fraction;
    const point = whole.length + exponent;
    let expanded;
    if (point <= 0) expanded = `0.${"0".repeat(-point)}${digits}`;
    else if (point >= digits.length) expanded = `${digits}${"0".repeat(point - digits.length)}`;
    else expanded = `${digits.slice(0, point)}.${digits.slice(point)}`;
    return `${negative ? "-" : ""}${expanded}`;
  }

  function convertScientificNotation(source) {
    const input = String(source || "").trim().toLowerCase().replace(/×/g, "*").replace(/\s+/g, "");
    const match = input.match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+))(?:e([+-]?\d+)|\*10\^?([+-]?\d+))?$/);
    if (!match) throw new Error("Enter a number such as 0.00042, 4.2e-4, or 4.2 × 10^-4.");
    const coefficient = Number(match[1]);
    const exponent = Number(match[2] || match[3] || 0);
    if (!Number.isFinite(coefficient) || !Number.isSafeInteger(exponent) || Math.abs(exponent) > 308) {
      throw new Error("The number or exponent is outside the supported range.");
    }
    const value = coefficient * Math.pow(10, exponent);
    if (!Number.isFinite(value)) throw new Error("The converted number is outside the supported range.");
    return {
      value,
      decimal: expandScientific(value.toString()),
      scientific: value === 0 ? "0 × 10^0" : value.toExponential(6).replace("e", " × 10^")
    };
  }

  return Object.freeze({
    calculateFraction,
    calculateMatrix,
    calculateProbability,
    calculateStatistics,
    convertIntegerBase,
    convertScientificNotation,
    evaluateExpression,
    parseMatrix
  });
});

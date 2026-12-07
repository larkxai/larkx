/**
 * Deterministic scores for extracted facts.
 *
 * Normalization, and nothing else:
 * - case is ignored
 * - "$" and "," are removed so "$1,850" matches "1850"
 * - whitespace collapses
 * - a missing value matches "", "none", "unspecified", "not specified", "unknown", or "n/a"
 * - level 2 asks for an empty answer string when the fact is absent, and that empty string scores as a hit
 * - a longer answer may contain the expected fact, but a digit must not continue a numeric token
 * - a shorter fragment of the expected fact is not a match
 * - think tags and markdown fences are removed before reading text
 *
 * JSON is parsed as written. Truncated objects are not closed. Missing fields
 * are not filled. A runtime status of COMPLETED is not a score.
 */

const ABSENT = /^(none|unspecified|not specified|unknown|n\/a|na|no deadline|no person)$/;
const SAYS_ABSENT =
  /\b(none|nobody|no one|not specified|unspecified|not stated|unknown|n\/a|no deadline|no person)\b/;

export function normalize(value) {
  return String(value ?? "")
    .toLowerCase()
    .replaceAll("$", "")
    .replaceAll(",", "")
    .replace(/\s+/g, " ")
    .trim();
}

export function visible(text) {
  return String(text ?? "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "");
}

export function firstObject(text) {
  const source = visible(text);
  const start = source.indexOf("{");
  if (start < 0) {
    return undefined;
  }
  let depth = 0;
  let quote = false;
  let escaped = false;
  for (let index = start; index < source.length; index += 1) {
    const character = source[index];
    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (character === "\\") {
        escaped = true;
      } else if (character === '"') {
        quote = false;
      }
      continue;
    }
    if (character === '"') {
      quote = true;
    } else if (character === "{") {
      depth += 1;
    } else if (character === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, index + 1);
      }
    }
  }
  return undefined;
}

export function blank(value) {
  const text = normalize(value);
  return text.length === 0 || ABSENT.test(text);
}

export function personHit(expected, actual) {
  if (normalize(expected) === "") {
    return blank(actual);
  }
  return normalize(actual) === normalize(expected);
}

function digit(character) {
  return character >= "0" && character <= "9";
}

function boundedIncludes(haystack, needle) {
  if (needle.length === 0 || needle.length > haystack.length) {
    return false;
  }
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, from);
    if (index < 0) {
      return false;
    }
    const before = index === 0 ? "" : haystack[index - 1];
    const after = index + needle.length >= haystack.length ? "" : haystack[index + needle.length];
    const startOk = before === "" || !digit(before) || !digit(needle[0]);
    const endOk = after === "" || !digit(after) || !digit(needle[needle.length - 1]);
    if (startOk && endOk) {
      return true;
    }
    from = index + 1;
  }
  return false;
}

export function textHit(expected, actual) {
  if (normalize(expected) === "") {
    return blank(actual);
  }
  const exp = normalize(expected);
  const act = normalize(actual);
  if (act === exp) {
    return true;
  }
  return boundedIncludes(act, exp);
}

export function scoreAnswer(question, text) {
  const answer = normalize(visible(text));
  const decoys = (question.decoys ?? []).filter((item) => boundedIncludes(answer, normalize(item)));
  if (question.absent) {
    const saysAbsent = SAYS_ABSENT.test(answer);
    const tp = saysAbsent && decoys.length === 0 ? 1 : 0;
    const fp = decoys.length + (saysAbsent || answer.length === 0 ? 0 : 1);
    return counts(tp, fp, tp === 1 ? 0 : 1, {
      schemaValid: null,
      invented: decoys,
      incorrect: saysAbsent || answer.length === 0 ? 0 : 1,
    });
  }
  const hit = boundedIncludes(answer, normalize(question.expect));
  return counts(hit ? 1 : 0, decoys.length, hit ? 0 : 1, {
    schemaValid: null,
    invented: decoys,
    incorrect: hit ? decoys.length : decoys.length + 1,
  });
}

export function scoreJsonAnswer(question, text) {
  const slice = firstObject(text);
  const prose = scoreAnswer(question, text);
  if (slice === undefined) {
    return counts(0, 0, 1, {
      schemaValid: false,
      proseHit: prose.recall === 1,
      invented: [],
      incorrect: 1,
    });
  }
  let value;
  try {
    value = JSON.parse(slice);
  } catch {
    return counts(0, 0, 1, {
      schemaValid: false,
      proseHit: prose.recall === 1,
      invented: [],
      incorrect: 1,
    });
  }
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value) ||
    typeof value.answer !== "string"
  ) {
    return counts(0, 0, 1, {
      schemaValid: false,
      proseHit: prose.recall === 1,
      invented: [],
      incorrect: 1,
    });
  }
  if (question.absent === true && blank(value.answer)) {
    return counts(1, 0, 0, {
      schemaValid: true,
      proseHit: prose.recall === 1,
      invented: [],
      incorrect: 0,
    });
  }
  const scored = scoreAnswer(question, value.answer);
  return { ...scored, schemaValid: true, proseHit: prose.recall === 1 };
}

export function scoreLines(expectedLines, actualLines) {
  const expected = expectedLines.map((line) => normalize(line));
  const actual = actualLines.map((line) => normalize(line)).filter((line) => line.length > 0);
  if (expected.length === 0) {
    const clean = actual.length === 0;
    return counts(clean ? 1 : 0, actual.length, clean ? 0 : actual.length, {
      schemaValid: true,
      invented: actual,
      incorrect: actual.length,
    });
  }
  const used = new Set();
  let matched = 0;
  for (const line of expected) {
    const index = actual.findIndex(
      (item, itemIndex) => !used.has(itemIndex) && textHit(line, item),
    );
    if (index >= 0) {
      used.add(index);
      matched += 1;
    }
  }
  return counts(matched, actual.length - matched, expected.length - matched, {
    schemaValid: true,
    invented: actual.filter((_, index) => !used.has(index)),
    incorrect: actual.length - matched,
  });
}

export function coreComplete(expectedTasks, actualTasks) {
  const actual = Array.isArray(actualTasks) ? actualTasks : [];
  if (expectedTasks.length === 0) {
    return actual.length === 0;
  }
  const used = new Set();
  for (const expected of expectedTasks) {
    const index = actual.findIndex((item, itemIndex) => {
      if (used.has(itemIndex) || !isRecord(item)) {
        return false;
      }
      return (
        personHit(expected.person, item.person) &&
        textHit(expected.action, item.action) &&
        textHit(expected.deadline, item.deadline)
      );
    });
    if (index < 0) {
      return false;
    }
    used.add(index);
  }
  return true;
}

export function amountFindings(expectedTasks, actualTasks) {
  const actual = Array.isArray(actualTasks) ? actualTasks : [];
  const used = new Set();
  const findings = {
    absent: 0,
    invented: 0,
    present: 0,
    wrong: 0,
    omitted: 0,
    unmatched: 0,
    extra: 0,
  };
  for (const expected of expectedTasks) {
    const index = actual.findIndex((item, itemIndex) => {
      if (used.has(itemIndex) || !isRecord(item)) {
        return false;
      }
      return (
        personHit(expected.person, item.person) &&
        textHit(expected.action, item.action) &&
        textHit(expected.deadline, item.deadline)
      );
    });
    if (index < 0) {
      findings.unmatched += 1;
      continue;
    }
    used.add(index);
    const amount = actual[index].amount;
    if (blank(expected.amount)) {
      if (amount === undefined) {
        findings.omitted += 1;
      } else if (blank(amount)) {
        findings.absent += 1;
      } else {
        findings.invented += 1;
      }
    } else if (textHit(expected.amount, amount ?? "")) {
      findings.present += 1;
    } else {
      findings.wrong += 1;
    }
  }
  findings.extra = actual.length - used.size;
  return findings;
}

export function scoreTasks(expectedTasks, actualTasks) {
  const actual = Array.isArray(actualTasks) ? actualTasks : [];
  if (expectedTasks.length === 0) {
    const clean = actual.length === 0;
    return counts(clean ? 1 : 0, actual.length, clean ? 0 : actual.length, {
      schemaValid: actual.every((item) => item !== null && typeof item === "object"),
      invented: actual.length,
      incorrect: actual.length,
      missing: 0,
    });
  }
  const used = new Set();
  let matched = 0;
  let incorrect = 0;
  for (const expected of expectedTasks) {
    let best = -1;
    let bestHits = 0;
    let bestWrong = 0;
    for (let index = 0; index < actual.length; index += 1) {
      if (used.has(index)) {
        continue;
      }
      const hits = fieldHits(expected, actual[index]);
      if (hits.matched > bestHits) {
        best = index;
        bestHits = hits.matched;
        bestWrong = hits.wrong;
      }
    }
    if (best >= 0 && bestHits >= 2) {
      used.add(best);
      incorrect += bestWrong;
      if (bestWrong === 0) {
        matched += 1;
      }
    }
  }
  const invented = actual.filter((_, index) => !used.has(index)).length;
  const missing = expectedTasks.length - used.size;
  return counts(matched, invented + (used.size - matched), missing + (used.size - matched), {
    schemaValid: actual.every(
      (item) => item !== null && typeof item === "object" && !Array.isArray(item),
    ),
    invented,
    incorrect,
    missing,
  });
}

export function scoreScalar(expected, params) {
  if (expected === null) {
    return null;
  }
  const hits = fieldHits(
    { person: expected.person, action: expected.action, deadline: expected.deadline, amount: "" },
    params ?? {},
  );
  const full = hits.wrong === 0 && hits.matched >= 3;
  return counts(full ? 1 : 0, full ? 0 : 1, full ? 0 : 1, {
    schemaValid: params !== null && typeof params === "object",
    invented: full ? [] : ["arguments"],
    incorrect: hits.wrong,
  });
}

export function f1(precision, recall) {
  if (precision + recall === 0) {
    return 0;
  }
  return (2 * precision * recall) / (precision + recall);
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function fieldHits(expected, actual) {
  const fields = [
    ["person", personHit],
    ["action", textHit],
    ["deadline", textHit],
    ["amount", textHit],
  ];
  let matched = 0;
  let wrong = 0;
  for (const [key, hit] of fields) {
    if (normalize(expected[key] ?? "") === "" && actual[key] === undefined) {
      matched += 1;
      continue;
    }
    if (hit(expected[key] ?? "", actual[key] ?? "")) {
      matched += 1;
    } else {
      wrong += 1;
    }
  }
  return { matched, wrong };
}

function counts(tp, fp, fn, extra) {
  const precision = tp + fp === 0 ? 1 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 1 : tp / (tp + fn);
  return {
    tp,
    fp,
    fn,
    precision: round(precision),
    recall: round(recall),
    f1: round(f1(precision, recall)),
    ...extra,
  };
}

function round(value) {
  return Math.round(value * 1000) / 1000;
}

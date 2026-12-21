// Template helpers for the ledger syntax preview

type Case = Record<string, unknown>;

function text(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && value.every((v) => typeof v === "string")) {
    return value.join("\n");
  }
  return JSON.stringify(value, null, 2);
}

// A file of cases is a JSON array, which arrives spread over numeric keys.
export function cases(file: Record<string, unknown>): Case[] {
  return Object.keys(file)
    .filter((key) => /^\d+$/.test(key))
    .map((key) => file[key] as Case);
}

// Everything about a case except its description and what is expected.
export function inputText(testCase: Case): string {
  const inputs = Object.entries(testCase).filter(
    ([key]) => key !== "description" && key !== "expected",
  );
  return inputs.length === 1
    ? text(inputs[0][1])
    : inputs.map(([key, value]) => `${key}: ${text(value)}`).join("\n");
}

export function expectedText(testCase: Case): string {
  return text(testCase.expected);
}

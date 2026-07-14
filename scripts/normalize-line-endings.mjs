import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";

const output = execFileSync("git", ["ls-files", "--eol", "-z"]);
const records = output.toString("utf8").split("\0").filter(Boolean);
let normalized = 0;

for (const record of records) {
  const separator = record.indexOf("\t");
  if (separator === -1) continue;

  const metadata = record.slice(0, separator);
  const path = record.slice(separator + 1);
  const targetEnding = metadata.match(/\battr\/.*\beol=(lf|crlf)\b/)?.[1];

  if (!targetEnding || metadata.includes("w/-text")) continue;

  let stats;
  try {
    stats = statSync(path);
  } catch {
    continue;
  }
  if (!stats.isFile()) continue;

  const original = readFileSync(path);
  const lf = Buffer.from(
    original.toString("binary").replace(/\r\n?/g, "\n"),
    "binary",
  );
  const result =
    targetEnding === "crlf"
      ? Buffer.from(lf.toString("binary").replace(/\n/g, "\r\n"), "binary")
      : lf;

  if (!original.equals(result)) {
    writeFileSync(path, result);
    normalized += 1;
  }
}

console.log(
  normalized === 0
    ? "Line endings already comply with .gitattributes."
    : `Normalized line endings in ${normalized} file(s).`,
);

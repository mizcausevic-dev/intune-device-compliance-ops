#!/usr/bin/env node
import { readFileSync, writeFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

import { analyze } from "./analyze.js";
import { toMarkdown, toSummary } from "./format.js";
import type { ComplianceOptions, DeviceInput } from "./types.js";

type Format = "json" | "markdown" | "summary";

interface Args {
  input?: string;
  format: Format;
  now?: string;
  staleAfterDays?: number;
  failOnHigh: boolean;
  out?: string;
  help: boolean;
}

const FORMATS: Format[] = ["json", "markdown", "summary"];

function parseArgs(argv: string[]): Args {
  const args: Args = { format: "json", failOnHigh: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") args.help = true;
    else if (a === "--format") {
      const v = argv[++i] as Format;
      if (!FORMATS.includes(v)) throw new Error(`--format must be one of: ${FORMATS.join(", ")}`);
      args.format = v;
    } else if (a === "--now") args.now = argv[++i];
    else if (a === "--stale-after-days") args.staleAfterDays = Number(argv[++i]);
    else if (a === "--fail-on-high") args.failOnHigh = true;
    else if (a === "--out") args.out = argv[++i];
    else if (!a.startsWith("-")) args.input = a;
    else throw new Error(`Unknown option: ${a}`);
  }
  return args;
}

const HELP = `intune-device-compliance-ops — analyze Microsoft Intune managedDevices exports

Usage:
  intune-device-compliance <export.json> [--format json|markdown|summary]
                                         [--now <iso>] [--stale-after-days N]
                                         [--fail-on-high] [--out FILE]

Input:
  Microsoft Graph deviceManagement/managedDevices JSON — single device, array,
  or the standard \`{ "value": [ ... ] }\` collection envelope.

Findings:
  - high     noncompliant-device, jailbroken-device, missing-encryption,
             stale-checkin > 2×N days.
  - medium   in-grace-period, outdated-os-version, orphaned-device,
             stale-checkin between N and 2N days.
  - info     personal-device-with-corporate-policy (BYOD scope check).

Exit code:
  0 — no high findings (or --fail-on-high not set)
  1 — high finding AND --fail-on-high set
  2 — usage / I/O error`;

export function run(argv: string[]): number {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    process.stderr.write(`${(e as Error).message}\n`);
    return 2;
  }
  if (args.help || !args.input) {
    process.stdout.write(`${HELP}\n`);
    return args.help ? 0 : 2;
  }

  let payload: DeviceInput;
  try {
    payload = JSON.parse(readFileSync(args.input, "utf8")) as DeviceInput;
  } catch (e) {
    process.stderr.write(`error reading input: ${(e as Error).message}\n`);
    return 2;
  }

  const opts: ComplianceOptions = {};
  if (args.now) opts.now = args.now;
  if (args.staleAfterDays !== undefined) opts.staleAfterDays = args.staleAfterDays;

  const report = analyze(payload, opts);

  let out: string;
  if (args.format === "json") out = JSON.stringify(report, null, 2);
  else if (args.format === "markdown") out = toMarkdown(report);
  else out = toSummary(report);

  if (args.out) writeFileSync(args.out, `${out}\n`, "utf8");
  else process.stdout.write(`${out}\n`);

  if (args.failOnHigh && !report.ok) return 1;
  return 0;
}

// npm starts an installed command through a link on Linux and macOS. Compare the
// real path, or the command exits 0 without running.
function startedDirectly(): boolean {
  const started = process.argv[1];
  if (started === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(started)).href;
  } catch {
    return false;
  }
}

const invokedDirectly = startedDirectly();

if (invokedDirectly) {
  try {
    process.exit(run(process.argv.slice(2)));
  } catch (e) {
    process.stderr.write(`fatal: ${(e as Error).message}\n`);
    process.exit(2);
  }
}

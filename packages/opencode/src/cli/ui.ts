import { EOL } from "os"
import { Schema } from "effect"

const wordmark = [
  " █████  █   █ ████  █ █████   ████  ███  ████  █████",
  "█   █ █   █ █   █ █   █     █    █   █ █   █ █    ",
  "█████ █   █ █   █ █   █     █    █   █ █   █ ████ ",
  "█   █ █   █ █   █ █   █     █    █   █ █   █ █    ",
  "█   █  ███  ████  █   █     ████  ███  ████  █████",
]

const tagline = "code audit   ·   bug hunt"

export class CancelledError extends Schema.TaggedErrorClass<CancelledError>()("UICancelledError", {}) {}

export const Style = {
  TEXT_HIGHLIGHT: "\x1b[38;5;180m",
  TEXT_HIGHLIGHT_BOLD: "\x1b[38;5;180m\x1b[1m",
  TEXT_DIM: "\x1b[90m",
  TEXT_DIM_BOLD: "\x1b[90m\x1b[1m",
  TEXT_NORMAL: "\x1b[0m",
  TEXT_NORMAL_BOLD: "\x1b[1m",
  TEXT_WARNING: "\x1b[93m",
  TEXT_WARNING_BOLD: "\x1b[93m\x1b[1m",
  TEXT_DANGER: "\x1b[91m",
  TEXT_DANGER_BOLD: "\x1b[91m\x1b[1m",
  TEXT_SUCCESS: "\x1b[92m",
  TEXT_SUCCESS_BOLD: "\x1b[92m\x1b[1m",
  TEXT_INFO: "\x1b[94m",
  TEXT_INFO_BOLD: "\x1b[94m\x1b[1m",
}

export function println(...message: string[]) {
  print(...message)
  process.stderr.write(EOL)
}

export function print(...message: string[]) {
  blank = false
  process.stderr.write(message.join(" "))
}

let blank = false
export function empty() {
  if (blank) return
  println("" + Style.TEXT_NORMAL)
  blank = true
}

function center(line: string, width: number) {
  const pad = Math.max(0, Math.floor((width - line.length) / 2))
  return " ".repeat(pad) + line
}

export function logo(pad?: string) {
  const width = process.stdout.columns || process.stderr.columns || 80
  const gold = process.stderr.isTTY || process.stdout.isTTY ? "\x1b[38;5;180m" : ""
  const mute = process.stderr.isTTY || process.stdout.isTTY ? "\x1b[38;5;245m" : ""
  const reset = process.stderr.isTTY || process.stdout.isTTY ? "\x1b[0m" : ""
  const lines = [...wordmark.map((row) => gold + center(row, width) + reset), mute + center(tagline, width) + reset]
  return (pad ? lines.map((line) => pad + line) : lines).join(EOL)
}

export async function input(prompt: string): Promise<string> {
  const readline = require("readline")
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  })

  return new Promise((resolve) => {
    rl.question(prompt, (answer: string) => {
      rl.close()
      resolve(answer.trim())
    })
  })
}

export function error(message: string) {
  if (message.startsWith("Error: ")) {
    message = message.slice("Error: ".length)
  }
  println(Style.TEXT_DANGER_BOLD + "Error: " + Style.TEXT_NORMAL + message)
}

export * as UI from "./ui"

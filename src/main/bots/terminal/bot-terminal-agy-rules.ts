// Antigravity truncates a single file at 24,000 bytes; keep each rule file below that cap.
export const AGY_RULE_FILE_MAX_BYTES = 20_000
export const AGY_RULE_WARN_TOTAL_BYTES = 45_000
export const AGY_RULE_FRONTMATTER = '---\ntrigger: always_on\n---\n\n'

type ActiveQuotedFence = {
  labelLine: string | null
  openFence: string
  closeFence: string
}

function splitPreservingLines(text: string): string[] {
  if (text.length === 0) {
    return ['']
  }
  const lines: string[] = []
  let start = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      lines.push(text.slice(start, i + 1))
      start = i + 1
    }
  }
  if (start < text.length) {
    lines.push(text.slice(start))
  }
  return lines
}

function splitStringByUtf8Bytes(text: string, maxBytes: number): string[] {
  const parts: string[] = []
  let current = ''
  let currentBytes = 0
  // Iterating code points keeps surrogate pairs and multi-byte UTF-8 sequences intact.
  for (const ch of text) {
    const chBytes = Buffer.byteLength(ch, 'utf8')
    if (chBytes > maxBytes) {
      throw new Error(`UTF-8 byte limit (${maxBytes}) is too small for a single character`)
    }
    if (currentBytes + chBytes > maxBytes && current.length > 0) {
      parts.push(current)
      current = ch
      currentBytes = chBytes
    } else {
      current += ch
      currentBytes += chBytes
    }
  }
  if (current.length > 0 || parts.length === 0) {
    parts.push(current)
  }
  return parts
}

function stripLineEnding(line: string): string {
  const withoutLf = line.endsWith('\n') ? line.slice(0, -1) : line
  return withoutLf.endsWith('\r') ? withoutLf.slice(0, -1) : withoutLf
}

function isOrcaQuotedLabel(trimmedLine: string): boolean {
  return trimmedLine.startsWith('[Orca:') && trimmedLine.endsWith(']')
}

function isOpenFenceLine(trimmedLine: string): boolean {
  return /^<{3,}$/.test(trimmedLine)
}

function fenceCloseSuffix(chunk: string, fence: ActiveQuotedFence): string {
  return chunk.endsWith('\n') ? `${fence.closeFence}\n` : `\n${fence.closeFence}\n`
}

function fenceReopenPrefix(fence: ActiveQuotedFence): string {
  return fence.labelLine ? `${fence.labelLine}\n${fence.openFence}\n` : `${fence.openFence}\n`
}

/** Splits `preamble` into always_on rule files within `maxFileBytes`, preserving `<<<`/`>>>` fences. */
export function splitAgyRulePreamble(
  preamble: string,
  maxFileBytes = AGY_RULE_FILE_MAX_BYTES
): string[] {
  const headerBytes = Buffer.byteLength(AGY_RULE_FRONTMATTER, 'utf8')
  const maxBodyBytes = maxFileBytes - headerBytes
  if (maxBodyBytes < 4) {
    throw new Error(`maxFileBytes (${maxFileBytes}) is too small for rule frontmatter`)
  }
  const lines = splitPreservingLines(preamble)
  const chunks: string[] = []
  let current = ''
  let currentBytes = 0
  let activeFence: ActiveQuotedFence | null = null

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]!
    const trimmed = stripLineEnding(line)

    if (activeFence === null) {
      const nextLine = idx + 1 < lines.length ? lines[idx + 1]! : null
      const nextTrimmed = nextLine !== null ? stripLineEnding(nextLine) : ''
      const pairedFence =
        nextLine !== null && isOrcaQuotedLabel(trimmed) && isOpenFenceLine(nextTrimmed)
      const standaloneFence = !pairedFence && isOpenFenceLine(trimmed)
      if (pairedFence || standaloneFence) {
        const openLine = pairedFence ? nextLine! : line
        const openFence = pairedFence ? nextTrimmed : trimmed
        const unit = pairedFence ? `${line}${openLine}` : line
        const unitBytes = Buffer.byteLength(unit, 'utf8')
        const fence: ActiveQuotedFence = {
          labelLine: pairedFence ? trimmed : null,
          openFence,
          closeFence: '>'.repeat(openFence.length)
        }
        const firstBodyIdx = pairedFence ? idx + 2 : idx + 1
        const firstBodyBytes =
          firstBodyIdx < lines.length ? Buffer.byteLength(lines[firstBodyIdx]!, 'utf8') : 0
        const closeReserved = Buffer.byteLength(`\n${fence.closeFence}\n`, 'utf8')
        if (
          current.length > 0 &&
          currentBytes + unitBytes + Math.min(firstBodyBytes, 64) + closeReserved > maxBodyBytes
        ) {
          chunks.push(current)
          current = ''
          currentBytes = 0
        }
        current += unit
        currentBytes += unitBytes
        activeFence = fence
        if (pairedFence) {
          idx += 1
        }
        continue
      }
    }

    if (activeFence !== null) {
      const fence = activeFence
      if (trimmed === fence.closeFence) {
        const lineBytes = Buffer.byteLength(line, 'utf8')
        current += line
        currentBytes += lineBytes
        activeFence = null
        continue
      }
      const lineBytes = Buffer.byteLength(line, 'utf8')
      const closeReserved = Buffer.byteLength(fence.closeFence, 'utf8') + 2
      const reopen = fenceReopenPrefix(fence)
      const reopenBytes = Buffer.byteLength(reopen, 'utf8')
      const maxInsideLineBytes = maxBodyBytes - reopenBytes - closeReserved
      if (maxInsideLineBytes >= 4 && lineBytes > maxInsideLineBytes) {
        if (current.length > 0 && current !== reopen) {
          chunks.push(`${current}${fenceCloseSuffix(current, fence)}`)
          current = reopen
          currentBytes = reopenBytes
        }
        const pieces = splitStringByUtf8Bytes(line, maxInsideLineBytes)
        for (let i = 0; i < pieces.length - 1; i += 1) {
          const pieceChunk = `${current}${pieces[i]!}`
          chunks.push(`${pieceChunk}${fenceCloseSuffix(pieceChunk, fence)}`)
          current = reopen
          currentBytes = reopenBytes
        }
        const lastPiece = pieces.at(-1) ?? ''
        current += lastPiece
        currentBytes += Buffer.byteLength(lastPiece, 'utf8')
      } else if (currentBytes + lineBytes + closeReserved > maxBodyBytes && current.length > 0) {
        chunks.push(`${current}${fenceCloseSuffix(current, fence)}`)
        current = `${reopen}${line}`
        currentBytes = reopenBytes + lineBytes
      } else {
        current += line
        currentBytes += lineBytes
      }
      continue
    }

    const lineBytes = Buffer.byteLength(line, 'utf8')
    if (lineBytes > maxBodyBytes) {
      if (current.length > 0) {
        chunks.push(current)
        current = ''
        currentBytes = 0
      }
      const pieces = splitStringByUtf8Bytes(line, maxBodyBytes)
      for (let i = 0; i < pieces.length - 1; i += 1) {
        chunks.push(pieces[i]!)
      }
      current = pieces.at(-1) ?? ''
      currentBytes = Buffer.byteLength(current, 'utf8')
    } else if (currentBytes + lineBytes > maxBodyBytes && current.length > 0) {
      chunks.push(current)
      current = line
      currentBytes = lineBytes
    } else {
      current += line
      currentBytes += lineBytes
    }
  }
  if (chunks.length === 0 || current.length > 0) {
    chunks.push(current)
  }
  return chunks.map((body) => `${AGY_RULE_FRONTMATTER}${body}`)
}

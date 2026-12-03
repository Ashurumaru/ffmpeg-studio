/**
 * Converts a UTF-8 string into an ANSI-encoded string so that when Windows passes
 * command-line arguments via CP_ACP (cp1251) to a non-Unicode C/C++ executable
 * like whisper-cli.exe, the resulting char** bytes equal the original UTF-8 bytes.
 *
 * Exact Node.js equivalent of ConvertTo-AnsiArgument in scripts/transcribe.ps1.
 */
export function encodeUtf8AsAnsiArgument(text: string, codePage: string = 'windows-1251'): string {
  if (!text) return text;
  if (codePage.toLowerCase() === 'utf-8' || codePage === '65001') {
    return text;
  }
  const utf8Bytes = Buffer.from(text, 'utf8');
  const decoder = new TextDecoder(codePage);
  return decoder.decode(utf8Bytes);
}

let cachedWindowsAcp: string | null = null;

export function getSystemAnsiCodePage(): string {
  if (process.platform !== 'win32') return 'utf-8';
  if (cachedWindowsAcp) return cachedWindowsAcp;
  // Default to windows-1251 on Russian Windows; can be overridden via env for testing
  const envCp = process.env.FFMPEG_STUDIO_ACP;
  if (envCp) {
    cachedWindowsAcp = envCp;
    return cachedWindowsAcp;
  }
  cachedWindowsAcp = 'windows-1251';
  return cachedWindowsAcp;
}

export function convertToAnsiArgument(text: string): string {
  return encodeUtf8AsAnsiArgument(text, getSystemAnsiCodePage());
}

/**
 * Splits a single CLI argument string (e.g. "-ml 60 -sow --suppress-regex \"foo bar\"")
 * into an argument array without invoking a shell.
 */
export function splitCliArgs(raw?: string): string[] {
  if (!raw || !raw.trim()) return [];
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let escaping = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaping) {
      current += ch;
      escaping = false;
      continue;
    }
    if (ch === '\\' && quote === '"') {
      const next = raw[i + 1];
      if (next === '"' || next === '\\') {
        escaping = true;
        continue;
      }
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (/\s/.test(ch)) {
      if (current.length > 0) {
        args.push(current);
        current = '';
      }
      continue;
    }
    current += ch;
  }

  if (current.length > 0) {
    args.push(current);
  }
  return args;
}

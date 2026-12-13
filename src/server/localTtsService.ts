import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

const PS_SAPI_LOOP = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$voices = $synth.GetInstalledVoices() | Where-Object { $_.Enabled } | ForEach-Object { $_.VoiceInfo.Name }
if ($voices -contains 'Microsoft Zira Desktop') {
  $synth.SelectVoice('Microsoft Zira Desktop')
} elseif ($voices -contains 'Microsoft David Desktop') {
  $synth.SelectVoice('Microsoft David Desktop')
}
$synth.Rate = 1
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $trimmed = $line.Trim()
  if (-not $trimmed) { continue }
  try {
    $text = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($trimmed))
    $ms = New-Object System.IO.MemoryStream
    $synth.SetOutputToWaveStream($ms)
    $synth.Speak($text)
    [Console]::Out.WriteLine([Convert]::ToBase64String($ms.ToArray()))
    [Console]::Out.Flush()
    $ms.Dispose()
  } catch {
    [Console]::Out.WriteLine('ERR')
    [Console]::Out.Flush()
  }
}
`;

let worker: ChildProcessWithoutNullStreams | null = null;
let stdoutBuffer = '';
let pendingQueue: Promise<void> = Promise.resolve();
let activeResolve: ((line: string) => void) | null = null;
let activeReject: ((err: Error) => void) | null = null;

function ensureWorker(): ChildProcessWithoutNullStreams {
  if (worker && !worker.killed && worker.exitCode === null) {
    return worker;
  }

  const encoded = Buffer.from(PS_SAPI_LOOP, 'utf16le').toString('base64');
  const child = spawn(
    'powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
    {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );

  stdoutBuffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk: string) => {
    stdoutBuffer += chunk;
    let nl = stdoutBuffer.indexOf('\n');
    while (nl !== -1) {
      const line = stdoutBuffer.slice(0, nl).trim();
      stdoutBuffer = stdoutBuffer.slice(nl + 1);
      if (line && activeResolve) {
        const res = activeResolve;
        activeResolve = null;
        activeReject = null;
        res(line);
      }
      nl = stdoutBuffer.indexOf('\n');
    }
  });

  child.on('exit', () => {
    if (worker === child) worker = null;
    if (activeReject) {
      const rej = activeReject;
      activeResolve = null;
      activeReject = null;
      rej(new Error('Windows local TTS worker exited.'));
    }
  });

  child.on('error', (err) => {
    if (worker === child) worker = null;
    if (activeReject) {
      const rej = activeReject;
      activeResolve = null;
      activeReject = null;
      rej(err);
    }
  });

  worker = child;
  return child;
}

export function canUseLocalWindowsTts(text: string): boolean {
  if (process.platform !== 'win32') return false;
  // en-US SAPI voices cannot pronounce Devanagari/Kannada scripts; let browser hi-IN/kn-IN handle those
  if (/[\u0900-\u097F\u0C80-\u0CFF]/.test(text)) return false;
  return Boolean(text.trim());
}

/**
 * Generates crisp local WAV speech audio using the persistent Windows SAPI worker (~50ms warm).
 */
export async function synthesizeLocalWindowsWav(
  text: string,
): Promise<{ audioBase64: string; mimeType: string; providerUsed: 'local_sapi' } | null> {
  if (!canUseLocalWindowsTts(text)) {
    return null;
  }

  const runJob = (): Promise<{ audioBase64: string; mimeType: string; providerUsed: 'local_sapi' } | null> =>
    new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | null = null;
      try {
        const proc = ensureWorker();
        const b64Input = Buffer.from(text.slice(0, 900), 'utf8').toString('base64');

        timer = setTimeout(() => {
          activeResolve = null;
          activeReject = null;
          try {
            proc.kill();
          } catch {
            // ignore
          }
          worker = null;
          reject(new Error('Local Windows TTS timed out.'));
        }, 8000);

        activeResolve = (line) => {
          if (timer) clearTimeout(timer);
          if (!line || line === 'ERR' || line.length < 40) {
            resolve(null);
            return;
          }
          resolve({
            audioBase64: line,
            mimeType: 'audio/wav',
            providerUsed: 'local_sapi',
          });
        };

        activeReject = (err) => {
          if (timer) clearTimeout(timer);
          reject(err);
        };

        proc.stdin.write(`${b64Input}\n`);
      } catch (err) {
        if (timer) clearTimeout(timer);
        reject(err instanceof Error ? err : new Error('Local TTS failure'));
      }
    });

  const jobPromise = pendingQueue.then(runJob, runJob);
  pendingQueue = jobPromise.then(
    () => undefined,
    () => undefined,
  );

  return jobPromise;
}

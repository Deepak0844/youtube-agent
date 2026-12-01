// How a Windows folder may be spelled when Docker is asked to mount it from inside the render service (a Linux container).
// Docker Desktop answers to one of several spellings depending on its backend: compose:up tries them on the user's own computer.

/** The forms to try, best guess first, for a folder like `C:\Users\me\data`; or a plain sentence when it cannot be mounted this way. */
export function windowsMountForms(winPath: string): { forms: string[] } | { problem: string } {
  if (/[,"\0\r\n]/.test(winPath)) return { problem: "The data folder path holds a comma, double quote or line break. Move the studio to a folder without them." };
  const m = /^([A-Za-z]):[\\/](.+)$/.exec(winPath);
  if (!m) return { problem: "The data folder must be on a drive with a letter (like C:\\...). A network share cannot be used." };
  const drive = m[1]!;
  const rest = m[2]!.replace(/\\/g, "/").replace(/\/+$/, "");
  return { forms: [`/run/desktop/mnt/host/${drive.toLowerCase()}/${rest}`, `/host_mnt/${drive.toLowerCase()}/${rest}`, `//${drive.toLowerCase()}/${rest}`, `${drive.toUpperCase()}:/${rest}`] };
}

/** The first form for which `works` says yes, trying in order; null when none does. */
export async function findMountRoot(forms: string[], works: (form: string) => Promise<boolean>): Promise<string | null> {
  for (const f of forms) if (await works(f)) return f;
  return null;
}

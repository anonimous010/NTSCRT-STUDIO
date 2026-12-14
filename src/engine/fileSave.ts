export type SaveDestination =
  | { kind: 'tauri'; path: string }
  | { kind: 'fsa'; handle: FileSystemFileHandle }
  | { kind: 'download'; filename: string };

interface TauriInternals {
  invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauri(): TauriInternals | null {
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__ ?? null;
}

export function isTauriDesktop(): boolean {
  return getTauri() !== null;
}

/**
 * Prompts the user with a native Save As dialog when supported (Tauri Desktop or File System Access API).
 * Returns null ONLY if the user explicitly clicked Cancel in the dialog.
 * Falls back to { kind: 'download' } when running inside a sandboxed iframe without File System Access.
 */
export async function pickSaveDestination(
  suggestedName: string,
  ext: string
): Promise<SaveDestination | null> {
  const tauri = getTauri();
  if (tauri) {
    const path = await tauri.invoke<string | null>('pick_save_path', {
      defaultName: suggestedName,
      ext,
    });
    if (!path) return null;
    return { kind: 'tauri', path };
  }

  const w = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types: { description: string; accept: Record<string, string[]> }[];
    }) => Promise<FileSystemFileHandle>;
  };

  if (typeof w.showSaveFilePicker === 'function') {
    try {
      const mime = ext === 'png' ? 'image/png' : `video/${ext}`;
      const desc =
        ext === 'png' ? 'PNG Image' : ext === 'mp4' ? 'MP4 Video' : 'WebM Video';
      const handle = await w.showSaveFilePicker({
        suggestedName,
        types: [{ description: desc, accept: { [mime]: [`.${ext}`] } }],
      });
      return { kind: 'fsa', handle };
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return null; // User explicitly cancelled the Save dialog
      }
      // SecurityError inside cross-origin iframe -> fall back cleanly
    }
  }

  return { kind: 'download', filename: suggestedName };
}

/**
 * Writes a Blob or Uint8Array to the chosen destination in 4MB chunks so 4GB RAM systems stay lean.
 */
export async function saveToDestination(
  dest: SaveDestination,
  data: Blob | Uint8Array
): Promise<string> {
  if (dest.kind === 'tauri') {
    const tauri = getTauri()!;
    const bytes =
      data instanceof Uint8Array
        ? data
        : new Uint8Array(await data.arrayBuffer());
    const CHUNK = 1024 * 1024;
    for (let offset = 0; offset < bytes.byteLength; offset += CHUNK) {
      const slice = bytes.subarray(offset, Math.min(bytes.byteLength, offset + CHUNK));
      await tauri.invoke('write_file_chunk', {
        path: dest.path,
        data: Array.from(slice),
        append: offset > 0,
      });
    }
    return `Saved to ${dest.path}`;
  }

  if (dest.kind === 'fsa') {
    const writable = await dest.handle.createWritable();
    if (data instanceof Blob) {
      if (typeof WritableStream !== 'undefined' && writable instanceof WritableStream) {
        await data.stream().pipeTo(writable);
      } else {
        await writable.write(data);
        await writable.close();
      }
    } else {
      const CHUNK = 2 * 1024 * 1024;
      const chunkBuf = new Uint8Array(Math.min(CHUNK, data.byteLength));
      for (let offset = 0; offset < data.byteLength; offset += CHUNK) {
        const end = Math.min(data.byteLength, offset + CHUNK);
        const len = end - offset;
        const view = len === chunkBuf.byteLength ? chunkBuf : chunkBuf.subarray(0, len);
        view.set(data.subarray(offset, end));
        await writable.write(view);
      }
      await writable.close();
    }
    return `Saved as ${dest.handle.name}`;
  }

  const blob =
    data instanceof Blob
      ? data
      : new Blob([data as unknown as BlobPart]);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = dest.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return `Downloaded ${dest.filename}`;
}

import { Capacitor } from "@capacitor/core";
import { Directory, Filesystem } from "@capacitor/filesystem";
import { Share } from "@capacitor/share";

const toBase64 = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * Gives a file to the user. In the Android app it is saved and the phone's share sheet opens (save to Files, send
 * on WhatsApp, open in Excel). In a browser it is simply downloaded.
 */
export async function saveFile(blob: Blob, fileName: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const written = await Filesystem.writeFile({ path: fileName, data: await toBase64(blob), directory: Directory.Cache });
    await Share.share({ title: fileName, url: written.uri, dialogTitle: "Save or send the report" });
    return;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Opens a file (a PDF or video from the ND chat) in the phone's own app for that type. In a browser it opens in a
 * new tab.
 */
export async function openFile(blob: Blob, fileName: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    const { FileOpener } = await import("@capacitor-community/file-opener");
    const safe = fileName.replace(/[^\w.-]+/g, "_") || "file";
    const written = await Filesystem.writeFile({ path: safe, data: await toBase64(blob), directory: Directory.Cache });
    await FileOpener.open({ filePath: written.uri, contentType: blob.type || "application/octet-stream", openWithDefault: true });
    return;
  }
  const url = URL.createObjectURL(blob);
  window.open(url, "_blank", "noopener");
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

import { BadRequestError } from "@/lib/errors";

/** The multipart form of starting and ending: the selfie, the position (or none), and the other fields. */
export async function attendanceForm(req: Request) {
  const form = await req.formData().catch(() => {
    throw new BadRequestError("Send the picture as multipart/form-data.");
  });
  const file = form.get("file");
  if (!(file instanceof File)) throw new BadRequestError("Take a picture of yourself.", { file: ["Take a picture of yourself."] });
  const text = (key: string) => {
    const v = form.get(key);
    return typeof v === "string" && v ? v : undefined;
  };
  const fix = text("lat") && text("lng") ? { lat: text("lat"), lng: text("lng"), accuracy: text("accuracy") ?? "0" } : null;
  return { file, fix, text };
}

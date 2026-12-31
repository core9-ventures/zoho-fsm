import { describe, expect, it } from "vitest";
import { oldPictureDay, pictureType, plateKeys, readOldPicture } from "@/modules/ds/pictures/old-pictures.rules";

const known = plateKeys([{ id: "JW1234", plate: "JW-1234" }, { id: "TLA123", plate: "TLA 123" }]);
const read = (path: string) => readOldPicture(path, known);

describe("folders of old pictures", () => {
  it("reads the vehicle, the label and the day from the folders", () => {
    expect(read("Old/JW-1234/12-05-2024/Before/front.jpg")).toEqual({ vid: "JW1234", category: "Before", date: "2024-05-12", name: "2024-05-12 12-05-2024 - Before - front.jpg" });
    expect(read("Old/After/tla 123/IMG_1.png")).toMatchObject({ vid: "TLA123", category: "After", date: null });
  });

  it("reads them from the file name too, which counts before the folder", () => {
    expect(read("May/JW1234 after 2024-05-12.jpeg")).toMatchObject({ vid: "JW1234", category: "After", date: "2024-05-12" });
    expect(read("JW-1234/Before/TLA-123.jpg").vid).toBe("TLA123");
  });

  it("does not guess", () => {
    expect(read("Old/XX-1/Before/a.jpg").vid).toBeNull();
    expect(read("AJW-12341/a.jpg").vid).toBeNull();
    expect(read("Before and after/JW-1234/a.jpg").category).toBeNull();
    expect(read("JW-1234/45-13-2024/a.jpg").date).toBeNull();
  });

  it("keeps two pictures with the same file name apart", () => {
    expect(read("JW-1234/Before/1.jpg").name).not.toBe(read("JW-1234/After/1.jpg").name);
  });

  it("takes the vehicle a person chose, and keeps single pictures with one name apart", () => {
    const one = (size: number) => readOldPicture("image.jpg", known, { vid: "JW1234", size });
    expect(one(10)).toMatchObject({ vid: "JW1234", name: "image (10).jpg" });
    expect(one(10).name).not.toBe(one(11).name);
    // The person counts before the name; a folder that already says the vehicle keeps the name it always had.
    expect(readOldPicture("JW-1234/Before/1.jpg", known, { vid: "TLA123", size: 10 })).toMatchObject({ vid: "TLA123", category: "Before", name: "JW-1234 - Before - 1 (10).jpg" });
    expect(readOldPicture("Old/JW-1234/Before/1.jpg", known, { vid: "JW1234", size: 10 }).name).toBe(read("Old/JW-1234/Before/1.jpg").name);
  });

  it("knows pictures by their ending and gives the day back", () => {
    expect([pictureType("a.JPG"), pictureType("a.heic"), pictureType("a.pdf")]).toEqual(["image/jpeg", "image/heic", null]);
    expect(oldPictureDay("2024-05-12 Before - a.jpg")).toBe("2024-05-12");
  });
});

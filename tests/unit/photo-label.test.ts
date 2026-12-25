import { describe, expect, it } from "vitest";
import { labelFromName, photoFileName } from "@/lib/ds/photo-label";

describe("labelFromName", () => {
  it("reads the label a file name says", () => {
    expect(labelFromName("ABC1234_after_2.jpg")).toBe("After");
    expect(labelFromName("Before-front.JPG")).toBe("Before");
    expect(labelFromName("delivery note 12.pdf")).toBe("Delivery challan");
    expect(labelFromName("cam_tampered.jpg")).toBe("Tampering Evidence");
  });
  it("says nothing when the name does not, or says two things", () => {
    expect(labelFromName("IMG_2031.jpg")).toBeNull();
    expect(labelFromName("before and after.jpg")).toBeNull();
    expect(labelFromName("afternoon.jpg")).toBeNull();
  });
});

describe("photoFileName", () => {
  const visit = { plate: "ABC-1234", type: "Service", date: new Date("2026-03-12") };
  it("names a download after the vehicle, day, work and label", () => {
    expect(photoFileName(visit, "Delivery challan", "x.JPG")).toBe("ABC-1234_2026-03-12_Service_Delivery-challan.jpg");
  });
  it("leaves out what is not known", () => {
    expect(photoFileName({ plate: null, type: "Service", date: null }, null, "x.png")).toBe("No-vehicle_Service.png");
  });
});

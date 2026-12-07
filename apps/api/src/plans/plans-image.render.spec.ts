import sharp from "sharp";
import { writeFileSync } from "node:fs";
import { renderPlansImage } from "./plans-image.render";

describe("Мої плани story image", () => {
  it("draws a 1080x1920 JPEG with the events and the link", async () => {
    const now = new Date("2026-12-07T12:00:00Z");
    const image = await renderPlansImage(
      [
        { title: "Гончарний вечір для початківців", startsAt: new Date("2026-12-08T16:00:00Z"), place: "Київ" },
        { title: "Кінопоказ просто неба: «Тіні забутих предків» з живою музикою", startsAt: new Date("2026-12-10T18:30:00Z"), place: "Київ" },
        { title: "Йога в парку", startsAt: new Date("2026-12-12T07:00:00Z"), place: null },
        { title: "Лекція про сучасне мистецтво", startsAt: new Date("2026-12-20T15:00:00Z"), place: "Онлайн" },
        { title: "Не влазить у картку", startsAt: new Date("2026-12-21T15:00:00Z"), place: "Львів" },
      ],
      "https://kiro.fineko.space/r/ABCD2345",
      now,
    );
    const meta = await sharp(image).metadata();
    expect(meta).toMatchObject({ format: "jpeg", width: 1080, height: 1920 });
    if (process.env.PLANS_IMAGE_OUT) writeFileSync(process.env.PLANS_IMAGE_OUT, image);
  });
});
